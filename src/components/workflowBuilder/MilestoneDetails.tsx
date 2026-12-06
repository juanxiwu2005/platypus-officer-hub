import { useEffect, useId, useMemo, useState } from "react"
import type { DemoState, Event, StepCond, StepTemplate, WorkflowMilestoneGraph } from "../../data/types"
import { roleLabels } from "../../data/structure"
import { officers } from "../../data/permissions"
import { coreCondition, isAsuStep, isCoreStep } from "../../engine/workflowPolicy"
import { EVENT_STEPS } from "../../engine/playbooks"
import { branchConditions, conditionLabel, conditionsOf, placementOf, resolveBranches } from "../../engine/workflowBranches"
import { taskCalendarOffset, workflowMilestoneDates, workflowMilestoneTaskDate, WORKFLOW_START, WORKFLOW_DONE } from "../../engine/workflowMilestones"
import { addDeadlineGroup, deadlineBinding, deadlineGroupLabel, deadlineGroupOf, deadlineTaskBinding, MAX_DEADLINE_GROUPS, moveDeadlineGroup, removeDeadlineGroup, setTaskDeadlineGroup, sortedDeadlineGroups, type DeadlineRule } from "../../engine/deadlineGroups"
import { conditionOptions, customConditionsError, eventTaskPlan, templateQuestions } from "../../engine/eventQuestions"
import { addDays, fmtLong } from "../../lib/dates"
import { WorkflowEffortInput } from "../setup/WorkflowEffortInput"
import { builderDeletionReason, deleteBuilderStep, type BuilderPolicy, type BuilderSnapshot, type BuilderTeam } from "./model"
import { addMilestoneBranch, assignMilestoneBranchTeam, moveMilestoneTask, setMilestoneTaskTeam } from "./milestoneCommands"
import { ownerContext, ownerGroups, ownerOptionLabel, teamDefaultOwner } from "./teamOwner"
import { teamTone } from "../../engine/teamOrgChart"
import { waitOptions, WORKFLOW_DEPENDENCIES_VISIBLE } from "./waitsFor"
import { WaitsForCombobox } from "./WaitsForCombobox"

interface Props {
  selected: string; snapshot: BuilderSnapshot; state: DemoState; teams: BuilderTeam[]; policy: BuilderPolicy; eventDate: string; event?: Event
  onEventDate: (date: string) => void; onChange: (next: BuilderSnapshot) => boolean
  onInsert: (position: "before" | "after") => void; onSelect: (id: string) => void; onClose: () => void
  /** Bulk assignment for the selected team branch; the builder owns the checked set. */
  selectMode: boolean; checkedCount: number
  onStartSelect: (branchId: string) => void; onAssign: (branchId: string) => void; onCancelSelect: () => void
  /** Starts the canvas connect mode from the selected task. */
  onConnect: () => void
}
const stepCount = (count: number) => `${count} step${count === 1 ? "" : "s"}`
export function milestoneStationTitle(graph: WorkflowMilestoneGraph, steps: StepTemplate[], id: string): string {
  return id === WORKFLOW_START ? graph.start.title : id === WORKFLOW_DONE ? graph.done.title : graph.eventDays.find(day => day.id === id)?.title ?? steps.find(step => step.key === id)?.title ?? id
}

export function MilestoneDetails(props: Props) {
  const { selected, snapshot, onChange, onClose } = props
  const graph = snapshot.milestoneGraph!
  const patchGraph = (patch: Partial<WorkflowMilestoneGraph>) => onChange({ ...snapshot, milestoneGraph: { ...graph, ...patch } })
  const step = snapshot.steps.find(item => item.key === selected)
  const day = graph.eventDays.find(item => item.id === selected)
  const endpoint = selected === WORKFLOW_START ? "start" : selected === WORKFLOW_DONE ? "done" : null
  const branch = graph.teamBranches.find(item => `branch:${item.id}` === selected)
  const branchTeam = branch && props.teams.find(team => team.id === branch.teamId)
  const group = selected.startsWith("group:") ? deadlineBinding(graph, selected.slice(6)) : undefined
  const newGroup = selected === "__new_group__" && !!graph.deadlineGroups
  const heading = step ? "Task details" : newGroup ? "New deadline group" : group ? `Deadline: ${group.label}` : selected === "__new_branch__" ? "Add team branch" : branch ? branchTeam ? `${branchTeam.name} path` : "Team branch" : day ? "Event day" : "Workflow station"
  return <section className="form-stack wfb-details" data-testid="workflow-builder-details" aria-label={`Details: ${milestoneStationTitle(graph, snapshot.steps, selected)}`}>
    <header className="wfb-detail-header"><div className="wfb-detail-title"><h3>{heading}</h3>{branch && <span className="tag">{stepCount(branch.stepIds.length)}</span>}</div><button type="button" className="btn small btn-quiet" onClick={onClose}>Close</button></header>
    {endpoint && <>
      <label>Station name<input maxLength={120} value={graph[endpoint].title} onChange={event => patchGraph({ [endpoint]: { ...graph[endpoint], title: event.target.value } })} /></label>
      <label>Details<textarea aria-label="Details" rows={5} maxLength={2000} value={graph[endpoint].details} onChange={event => patchGraph({ [endpoint]: { ...graph[endpoint], details: event.target.value } })} /></label>
    </>}
    {day && <>
      <label>Event day name<input maxLength={120} value={day.title} onChange={event => patchGraph({ eventDays: graph.eventDays.map(item => item.id === day.id ? { ...item, title: event.target.value } : item) })} /></label>
      <WholeNumber key={day.id} label="Days after Day 1" value={day.offsetDays} min={day === graph.eventDays[0] ? 0 : 1} max={365} disabled={day === graph.eventDays[0]} onCommit={offsetDays => patchGraph({ eventDays: graph.eventDays.map(item => item.id === day.id ? { ...item, offsetDays } : item) })} />
      <p className="small">{fmtLong(workflowMilestoneDates(graph, props.eventDate)[day.id])} · fixed date</p>
      {day === graph.eventDays[0] && <label>Preview event date<input type="date" value={props.eventDate} onChange={event => { if (/^\d{4}-\d{2}-\d{2}$/.test(event.target.value)) props.onEventDate(event.target.value) }} /><span className="small muted">Preview only</span></label>}
      <label>Details<textarea aria-label="Details" rows={5} maxLength={2000} value={day.details} onChange={event => patchGraph({ eventDays: graph.eventDays.map(item => item.id === day.id ? { ...item, details: event.target.value } : item) })} /></label>
    </>}
    {(selected === "__new_branch__" || selected.startsWith("branch:")) && <BranchDetails {...props} graph={graph} />}
    {step && <TaskDetails {...props} step={step} graph={graph} />}
    {(group || newGroup) && <GroupDetails {...props} graph={graph} groupId={group?.id ?? null} />}
  </section>
}

function BranchDetails({ selected, snapshot, graph, teams, onChange, onSelect, onClose, state, selectMode, checkedCount, onStartSelect, onAssign, onCancelSelect }: Props & { graph: WorkflowMilestoneGraph }) {
  const branch = graph.teamBranches.find(item => `branch:${item.id}` === selected)
  const [teamId, setTeam] = useState(teams[0]?.id ?? "")
  const [fromId, setFrom] = useState(graph.spine[0])
  const [toId, setTo] = useState(graph.spine.find(id => id !== WORKFLOW_START) ?? WORKFLOW_DONE)
  const from = branch?.fromId ?? fromId, to = branch?.toId ?? toId
  const patch = (values: Partial<NonNullable<typeof branch>>) => onChange({ ...snapshot, milestoneGraph: { ...graph, teamBranches: graph.teamBranches.map(item => item.id === branch?.id ? { ...item, ...values } : item) } })
  const label = (id: string) => milestoneStationTitle(graph, snapshot.steps, id)
  const teamSelect = <label>Team<select value={branch?.teamId ?? teamId} onChange={event => { if (branch) onChange(assignMilestoneBranchTeam(snapshot, branch.id, event.target.value)); else setTeam(event.target.value) }}><option value="">Choose team</option>{teams.map(team => <option value={team.id} key={team.id}>{team.name}</option>)}</select></label>
  const interval = <>
    <label>Starts at<select value={from} onChange={event => { if (branch) patch({ fromId: event.target.value }); else { setFrom(event.target.value); if (graph.spine.indexOf(event.target.value) >= graph.spine.indexOf(to)) setTo(graph.spine[graph.spine.indexOf(event.target.value) + 1]) } }}>{graph.spine.slice(0, -1).filter(id => !branch || graph.spine.indexOf(id) < graph.spine.indexOf(to)).map(id => <option key={id} value={id}>{label(id)}</option>)}</select></label>
    <label>Joins at<select value={to} onChange={event => branch ? patch({ toId: event.target.value }) : setTo(event.target.value)}>{graph.spine.filter(id => graph.spine.indexOf(id) > graph.spine.indexOf(from)).map(id => <option key={id} value={id}>{label(id)}</option>)}</select></label>
  </>
  if (!branch) return <>
    {teamSelect}
    {interval}
    <button type="button" className="btn btn-primary" disabled={!teams.some(team => team.id === teamId)} onClick={() => { const next = addMilestoneBranch(snapshot, { teamId, fromId: from, toId: to }); if (onChange(next)) { const fresh = next.milestoneGraph?.teamBranches.at(-1); if (fresh) onSelect(`branch:${fresh.id}`) } }}>Add branch</button>
  </>
  // Roster: current officers whose role the organization grouped into this team (Settings → Teams).
  const people = new Map(officers(state).map(person => [person.id, person]))
  const roster = branch.teamId ? state.roles.filter(role => state.org.workflowRoleTeams?.[role.id] === branch.teamId && role.holderId && people.has(role.holderId)).map(role => ({ id: role.id, text: `${people.get(role.holderId!)!.name.trim().split(/\s+/)[0]} · ${role.displayName}` })) : []
  return <>
    {teamSelect}
    <div className="form-stack tight">
      <span className="small muted" id={`wfb-roster-${branch.id}`}>Team roster</span>
      {roster.length ? <ul className="wfb-roster" aria-labelledby={`wfb-roster-${branch.id}`}>{roster.map(item => <li key={item.id} className="wfb-roster-chip">{item.text}</li>)}</ul> : <p className="small muted wfb-roster-empty">No roles mapped to this team yet. Map roles in Teams.</p>}
    </div>
    {interval}
    <div className="wfb-assign" role="group" aria-label="Assign steps">
      {selectMode ? <>
        <span className="tag accent" aria-live="polite">{stepCount(checkedCount)} selected</span>
        <div className="action-row">
          <button type="button" className="btn small btn-primary" disabled={!checkedCount} onClick={() => onAssign(branch.id)}>Assign {stepCount(checkedCount)}</button>
          <button type="button" className="btn small" onClick={onCancelSelect}>Cancel</button>
        </div>
        <p className="small muted">Click steps on the canvas to add or remove them.</p>
      </> : <button type="button" className="btn small" onClick={() => onStartSelect(branch.id)}>+ Select steps</button>}
    </div>
    <label>Description<textarea aria-label="Description" rows={3} maxLength={400} value={branch.details ?? ""} placeholder="What this team does on this path" onChange={event => patch({ details: event.target.value })} /></label>
    <div className="form-stack tight">
      <button type="button" className="btn small wfb-danger" disabled={!!branch.stepIds.length} onClick={() => { if (onChange({ ...snapshot, milestoneGraph: { ...graph, teamBranches: graph.teamBranches.filter(item => item.id !== branch.id) } })) onClose() }}>Delete team branch</button>
      {!!branch.stepIds.length && <p className="small muted">Move its steps first.</p>}
    </div>
  </>
}

function TaskDetails({ step, graph, snapshot, state, teams, policy, eventDate, onChange, onInsert, onClose, onConnect, event }: Props & { step: StepTemplate; graph: WorkflowMilestoneGraph }) {
  const { steps } = snapshot
  const [deadlineNote, setDeadlineNote] = useState<{ text: string; error: boolean } | null>(null)
  const patch = (value: Partial<StepTemplate>) => onChange({ ...snapshot, steps: steps.map(item => item.key === step.key ? { ...item, ...value } : item) })
  const locked = isAsuStep(step), cannotDelete = builderDeletionReason(step, policy, steps)
  // A step that came with the preset can be brought back by Versions → Restore Platypus preset.
  const restorable = policy === "standard" && !cannotDelete && !step.custom && EVENT_STEPS.some(original => original.key === step.key)
  const route = graph.teamBranches.find(item => item.stepIds.includes(step.key)), anchor = graph.taskAnchors[step.key]
  const anchorPatch = (value: Partial<typeof anchor>) => onChange({ ...snapshot, milestoneGraph: { ...graph, taskAnchors: { ...graph.taskAnchors, [step.key]: { ...anchor, ...value } } } })
  const due = workflowMilestoneTaskDate(graph, step.key, eventDate)
  const teamId = (graph.deadlineGroups ? snapshot.stepTeams[step.key] : route?.teamId ?? snapshot.stepTeams[step.key]) ?? ""
  const groups = graph.deadlineGroups ? sortedDeadlineGroups(graph).flatMap(item => item.bindings) : null
  const group = deadlineTaskBinding(graph, step.key) ?? deadlineGroupOf(graph, step.key)
  const owners = ownerContext(state, teams), teamDefault = teamDefaultOwner(owners, teamId || undefined, event?.teamLeads?.[teamId])
  const ownerLabels = roleLabels(state.roles)
  const ownerOptions = ownerGroups(owners)
  const listedOwner = !step.ownerRoleId || ownerOptions.some(item => item.roleIds.includes(step.ownerRoleId!))
  const chooseGroup = (groupId: string) => {
    const result = setTaskDeadlineGroup(steps, graph, step.key, groupId)
    if (result.error) { setDeadlineNote({ text: result.error, error: true }); return }
    if (result.graph === graph || onChange({ ...snapshot, milestoneGraph: result.graph })) setDeadlineNote(result.warning ? { text: result.warning, error: false } : null)
  }
  return <>
    <label>Task name<input value={step.title} maxLength={120} onChange={event => patch({ title: event.target.value })} /></label>
    <div className="form-stack tight">
      <span className="small muted" aria-hidden="true">Team</span>
      {teams.length ? <div className="wfb-pills" role="group" aria-label="Team">{teams.map(team => <button type="button" className={`chip wfdv-team-chip wfx-tone-${teamTone(teams, team.id) ?? "none"}`} key={team.id} aria-pressed={team.id === teamId} onClick={() => { if (team.id !== teamId) onChange(setMilestoneTaskTeam(snapshot, step.key, team.id)) }}>{team.name}</button>)}</div>
        : <p className="small muted">Create your club's teams in People &amp; teams first.</p>}
    </div>
    <div className="form-stack tight">
      <span className="small muted" aria-hidden="true">Deadline</span>
      {groups ? <>
        <div className="wfb-pills" role="group" aria-label="Deadline">{groups.map(item => <button type="button" className="chip" key={item.id} disabled={locked} aria-pressed={item.id === group?.id} onClick={() => { if (item.id !== group?.id) chooseGroup(item.id) }}>{item.label}</button>)}</div>
        {locked && <p className="small muted">School deadline: the rule engine sets this date.</p>}
        {deadlineNote && <p className={`small ${deadlineNote.error ? "late-text" : "wfb-note"}`} role={deadlineNote.error ? "alert" : "status"}>{deadlineNote.text}</p>}
      </> : <>
        <label>Event day<select disabled={locked} value={anchor.eventDayId} onChange={event => anchorPatch({ eventDayId: event.target.value })}>{graph.eventDays.map((day, index) => <option value={day.id} key={day.id}>Day {index + 1} · {day.title}</option>)}</select></label>
        <WholeNumber label="Finish by (T±)" value={anchor.offsetDays} min={-365} max={365} disabled={locked} onCommit={offsetDays => anchorPatch({ offsetDays })} />
        <label>Target unit<select disabled={locked} value={anchor.unit ?? "calendar"} onChange={event => anchorPatch({ unit: event.target.value as "calendar" | "business" })}><option value="calendar">Calendar days</option><option value="business">Business days</option></select></label>
      </>}
      {due && <p className="small muted">Preview target: {fmtLong(due)}.</p>}
    </div>
    <div className="form-stack tight">
      <label>Who does it<select value={step.teamDefaultOwner ? "__team_default__" : step.ownerRoleId ?? ""} onChange={event => {
        const value = event.target.value
        const role = state.roles.find(candidate => candidate.id === value)
        patch({ ownerRoleId: role?.id ?? null, teamDefaultOwner: value === "__team_default__" ? true : undefined, ...(role ? { fn: role.fn } : {}) })
      }}>
        <option value="">Not set</option>
        {(teamId || step.teamDefaultOwner) && <option value="__team_default__">Team default</option>}
        {!listedOwner && <option value={step.ownerRoleId!}>{ownerOptionLabel(state, step.ownerRoleId!, ownerLabels)}</option>}
        {ownerOptions.map(item => <optgroup key={item.label} label={item.label}>{item.roleIds.map(roleId => <option key={roleId} value={roleId}>{ownerOptionLabel(state, roleId, ownerLabels)}</option>)}</optgroup>)}
      </select></label>
      {step.teamDefaultOwner && <p className="small muted">{teamDefault.roleId
        ? `${teamDefault.hasLead ? "Team lead" : "Staffed team fallback"}: ${ownerOptionLabel(state, teamDefault.roleId, ownerLabels)}.`
        : "No eligible team officer. New tasks stay unassigned."}</p>}

    </div>
    <WorkflowEffortInput value={step.estDays} onCommit={patch} />
    {WORKFLOW_DEPENDENCIES_VISIBLE && <WaitsForFields step={step} graph={graph} snapshot={snapshot} teams={teams} eventDate={eventDate} patch={patch} />}
    <details className="wfb-advanced">
      <summary>Advanced</summary>
      <div className="form-stack">
        <ConditionField step={step} snapshot={snapshot} policy={policy} event={event} onChange={onChange} />
        {!groups && <label>Team branch<select value={route?.id ?? "__main__"} onChange={event => onChange(moveMilestoneTask(snapshot, step.key, event.target.value))}><option value="__main__">Main line</option>{graph.teamBranches.map(branch => <option key={branch.id} value={branch.id}>{teams.find(team => team.id === branch.teamId)?.name ?? "Choose team"} · {milestoneStationTitle(graph, steps, branch.fromId)} → {milestoneStationTitle(graph, steps, branch.toId)}</option>)}</select></label>}
        <label>Details<textarea aria-label="Details" rows={4} maxLength={400} value={step.why} onChange={event => patch({ why: event.target.value })} /></label>
        {locked && <p className="small muted">Locked by a school rule.</p>}
        {WORKFLOW_DEPENDENCIES_VISIBLE && <div className="action-row"><button type="button" className="btn small" onClick={onConnect}>Connect on canvas</button></div>}
        {!groups && <div className="action-row"><button type="button" className="btn small" onClick={() => onInsert("before")}>Add before</button><button type="button" className="btn small" onClick={() => onInsert("after")}>Add next</button></div>}
        <button type="button" className="btn small" disabled={!!cannotDelete} title={cannotDelete ?? undefined} onClick={() => { if (!cannotDelete && onChange(deleteBuilderStep(snapshot, step.key))) onClose() }}>Delete task</button>
        {cannotDelete && <p className="small muted">{cannotDelete}</p>}
        {restorable && <p className="small muted">Restore Platypus preset brings it back.</p>}
      </div>
    </details>
  </>
}

function WaitsForFields({ step, graph, snapshot, teams, eventDate, patch }: Pick<Props, "snapshot" | "teams" | "eventDate"> & {
  step: StepTemplate; graph: WorkflowMilestoneGraph; patch: (value: Partial<StepTemplate>) => boolean
}) {
  const { steps } = snapshot, fieldId = useId()
  const waits = step.dependsOn ?? []
  const options = useMemo(() => waitOptions(snapshot, step.key, teams, eventDate), [snapshot, step.key, teams, eventDate])
  const prerequisite = (id: string) => {
    const other = steps.find(candidate => candidate.key === id)
    const later = other && graph ? (() => { const mine = taskCalendarOffset(graph, step.key), theirs = taskCalendarOffset(graph, id); return mine !== null && theirs !== null && theirs > mine })() : false
    const otherGroup = other ? deadlineGroupOf(graph, id) : null
    const teamName = teams.find(team => team.id === snapshot.stepTeams[id])?.name
    return <li className="wfb-prerequisite small" key={id}>
      <span className="wfb-prerequisite-text"><span>{other?.title || "Missing task"}</span>{other && <span className="small muted">{[teamName, otherGroup ? deadlineGroupLabel(otherGroup.offsetDays) : null].filter(Boolean).join(" · ")}</span>}</span>
      {later && <span className="tag warn">Due later</span>}
      <button type="button" className="link" aria-label={`Remove prerequisite ${other?.title ?? id}`} onClick={() => patch({ dependsOn: waits.filter(key => key !== id) })}>Remove</button>
    </li>
  }
  const unlocks = steps.filter(candidate => candidate.dependsOn?.includes(step.key))
  return <div className="form-stack tight">
      <span className="small muted" id={`${fieldId}-waits`}>Waits for</span>
      {waits.length ? <ul className="wfb-prerequisites" aria-labelledby={`${fieldId}-waits`}>{waits.map(prerequisite)}</ul> : null}
      <WaitsForCombobox options={options} labelledBy={`${fieldId}-waits`} onAdd={key => patch({ dependsOn: [...waits, key] })} />
      {unlocks.length > 0 && <p className="small muted">Unlocks: {unlocks.map(candidate => candidate.title || "Untitled task").join(", ")}</p>}
    </div>
}

type CustomQuestion = NonNullable<BuilderSnapshot["customConditions"]>[number]
const tidyQuestion = (label: string) => label.trim().replace(/\?+$/, "").trim()

/** Only a deliberate editor action replaces an older step's combined predicates. */
function ConditionField({ step, snapshot, policy, event, onChange }: { step: StepTemplate; snapshot: BuilderSnapshot; policy: BuilderPolicy; event?: Event; onChange: (next: BuilderSnapshot) => boolean }) {
  const { steps, branches } = snapshot
  const custom = snapshot.customConditions ?? []
  const definitions = resolveBranches(steps, branches)
  const situations = definitions.filter(item => branchConditions(item).length > 0 && (policy === "standard" || branches?.some(branch => branch.id === item.id) || steps.some(task => placementOf(task).branchId === item.id)))
  const builtIns = conditionOptions({}).filter(option => option.kind === "standard")
  const fixed = (task: StepTemplate) => isAsuStep(task) || (policy === "standard" && isCoreStep(task))
  const placement = placementOf(step)
  const currentCustom = custom.find(item => item.id === step.customCond)
  const predicates = fixed(step) && policy === "standard" && isCoreStep(step)
    ? [coreCondition(step)].filter((cond): cond is StepCond => !!cond)
    : conditionsOf(step, definitions)
  const summary = [...new Set(predicates.map(conditionLabel)), ...(currentCustom && !fixed(step) ? [currentCustom.label] : [])]
  const current = currentCustom ? `custom:${currentCustom.id}` : step.cond ? `condition:${step.cond}` : situations.some(item => item.id === placement.branchId) ? `branch:${placement.branchId}` : ""
  const fieldId = useId()
  const [choosing, setChoosing] = useState(false)
  const [adding, setAdding] = useState(false)
  const [label, setLabel] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [managing, setManaging] = useState("")
  const [editing, setEditing] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [replacement, setReplacement] = useState("")
  const active = custom.find(item => item.id === managing) ?? currentCustom ?? custom[0]
  const affected = active ? steps.filter(item => item.customCond === active.id) : []

  const changeTask = (item: StepTemplate, choice: string): StepTemplate => {
    const { cond: _oldCondition, customCond: _oldQuestion, ...rest } = item
    void _oldCondition; void _oldQuestion
    const priorBranch = placementOf(item).branchId
    const branchId = choice.startsWith("branch:") ? choice.slice(7) : situations.some(definition => definition.id === priorBranch) ? "main" : priorBranch
    const branch = situations.find(value => value.id === branchId)
    return { ...rest, placement: { branchId, order: placementOf(item).order }, stepKind: choice ? "situation" : "core",
      ...(branch ? { phase: branch.side === "after_event" ? "close" : "prepare" } : {}),
      ...(choice.startsWith("condition:") ? { cond: choice.slice(10) as StepCond } : {}),
      ...(choice.startsWith("custom:") ? { customCond: choice.slice(7) } : {}) }
  }
  const choose = (choice: string, questions = custom) => onChange({ ...snapshot, customConditions: questions,
    steps: steps.map(item => item.key === step.key ? changeTask(item, choice) : item) })
  const clearEdit = () => { setAdding(false); setEditing(false); setRemoving(false); setReplacement(""); setLabel(""); setError(null) }
  const saveQuestions = (next: CustomQuestion[], save: () => boolean) => {
    const name = tidyQuestion(label).toLowerCase()
    const school = templateQuestions({ kind: policy, steps, branches }).school
    const duplicate = [...builtIns, ...school].some(item => tidyQuestion(item.label).toLowerCase() === name)
    const problem = duplicate ? "Use the existing event question instead." : customConditionsError(next)
    if (problem) { setError(problem); return }
    if (save()) { clearEdit(); setChoosing(false) }
  }
  const add = () => {
    let n = custom.length + 1
    while (custom.some(item => item.id === `cc-${n}`)) n++
    const id = `cc-${n}`, next = [...custom, { id, label: tidyQuestion(label) }]
    saveQuestions(next, () => choose(`custom:${id}`, next))
  }
  const rename = () => {
    if (!active) return
    const next = custom.map(item => item.id === active.id ? { ...item, label: tidyQuestion(label) } : item)
    saveQuestions(next, () => onChange({ ...snapshot, customConditions: next }))
  }
  const remove = () => {
    if (!active || affected.some(fixed) || (affected.length && !replacement)) return
    const next = custom.filter(item => item.id !== active.id)
    const changed = steps.map(item => {
      if (item.customCond !== active.id) return item
      return replacement === "always" ? changeTask(item, "") : { ...item, customCond: replacement }
    })
    if (onChange({ ...snapshot, steps: changed, customConditions: next })) { clearEdit(); setManaging("") }
  }
  const description = summary.length ? summary.join(" and ") : "Always"
  if (event || fixed(step)) {
    const included = event && eventTaskPlan({ kind: policy, ...snapshot }, event).tasks.some(item => item.key === step.key)
    return <div className="form-stack tight">
      <strong className="small">When this task applies</strong>
      <span className="small">{isAsuStep(step) ? "School requirement" : !event ? `Fixed template rule · ${description}` : description}</span>
      {event && <span className="small muted">{included ? "Applies to this event" : "Does not apply to this event"}{currentCustom ? ` · ${currentCustom.label}: ${event.customChecks?.[currentCustom.id] ? "Yes" : "No"}` : ""}</span>}
    </div>
  }

  return <div className="form-stack tight">
    <span className="small muted" id={`${fieldId}-label`}>When this task applies</span>
    <div className="wfb-pills" role="group" aria-labelledby={`${fieldId}-label`}>
      <button type="button" className="chip" aria-pressed={!current && !choosing} onClick={() => { if (!current || choose("")) { setChoosing(false); clearEdit() } }}>Always</button>
      <button type="button" className="chip" aria-pressed={!!current || choosing} onClick={() => setChoosing(true)}>Only if …</button>
    </div>
    {!choosing && current && <p className="small muted">{description}</p>}
    {choosing && <label>Only if<select aria-label="Only if" value={adding ? "__add__" : current} onChange={change => {
      const next = change.target.value
      clearEdit()
      if (next === "__add__") setAdding(true)
      else if (next && (next === current || choose(next))) setChoosing(false)
    }}>
      <option value="">Choose a question</option>
      <optgroup label="Standard event options">
        {situations.map(item => <option key={item.id} value={`branch:${item.id}`}>{item.title} checklist</option>)}
        {builtIns.map(item => <option key={item.value} value={`condition:${item.value}`}>{item.label}</option>)}
      </optgroup>
      {custom.length > 0 && <optgroup label="This workflow's questions">{custom.map(item => <option key={item.id} value={`custom:${item.id}`}>{item.label}</option>)}</optgroup>}
      <option value="__add__">+ Add question</option>
    </select></label>}
    {summary.length > 1 && <p className="small muted">Existing rules: {description}. Choosing a different rule replaces them.</p>}
    {currentCustom && <p className="small muted">New event asks “{currentCustom.label}?” and creates this task on Yes.</p>}
    {adding && <div className="form-stack tight">
      <label>New question<input value={label} maxLength={60} onChange={change => setLabel(change.target.value)} autoFocus /></label>
      <span className="small muted">The task is created if the answer is Yes.</span>
      <div className="action-row"><button type="button" className="btn small" disabled={!tidyQuestion(label)} onClick={add}>Add question</button>
        <button type="button" className="btn small" onClick={clearEdit}>Cancel</button></div>
    </div>}
    {active && !adding && <details>
      <summary>Manage questions</summary>
      <div className="form-stack tight">
        <label>Question<select value={active.id} onChange={change => { setManaging(change.target.value); clearEdit() }}>
          {custom.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select></label>
        {!!affected.length && <p className="small muted">Used by {affected.map(item => item.title).join(", ")}.</p>}
        {!editing && !removing && <div className="action-row">
          <button type="button" className="btn small" onClick={() => { setLabel(active.label); setEditing(true) }}>Rename question</button>
          <button type="button" className="btn small wfb-danger" disabled={affected.some(fixed)} onClick={() => setRemoving(true)}>Delete question</button>
        </div>}
        {editing && <div className="form-stack tight">
          <label>Question text<input value={label} maxLength={60} onChange={change => setLabel(change.target.value)} /></label>
          <div className="action-row"><button type="button" className="btn small" disabled={!tidyQuestion(label)} onClick={rename}>Save question</button>
            <button type="button" className="btn small" onClick={clearEdit}>Cancel</button></div>
        </div>}
        {removing && <div className="form-stack tight" role="group" aria-label="Confirm question deletion">
          <strong>Delete “{active.label}”?</strong>
          {!!affected.length && <label>For tasks using this question<select value={replacement} onChange={change => setReplacement(change.target.value)}>
            <option value="">Choose what happens</option><option value="always">Always create these tasks</option>
            {custom.filter(item => item.id !== active.id).map(item => <option key={item.id} value={item.id}>Ask “{item.label}?” instead</option>)}
          </select></label>}
          <div className="action-row"><button type="button" className="btn small wfb-danger" disabled={!!affected.length && !replacement} onClick={remove}>Confirm delete question</button>
            <button type="button" className="btn small" onClick={clearEdit}>Cancel</button></div>
        </div>}
      </div>
    </details>}
    {error && <p className="small late-text" role="alert">{error}</p>}
  </div>
}

function WholeNumber({ label, value, min, max, disabled, onCommit }: { label: string; value: number; min: number; max: number; disabled?: boolean; onCommit: (value: number) => boolean }) {
  const [raw, setRaw] = useState(String(value)), [invalid, setInvalid] = useState(false)
  useEffect(() => { setRaw(String(value)); setInvalid(false) }, [value])
  return <label>{label}<input aria-label={label} type="number" inputMode="numeric" step={1} min={min} max={max} disabled={disabled} value={raw} aria-invalid={invalid || undefined} onChange={event => {
    const text = event.target.value; setRaw(text)
    const next = Number(text)
    if (!text || !Number.isInteger(next) || next < min || next > max) { setInvalid(true); return }
    setInvalid(!onCommit(next))
  }} onBlur={() => { if (invalid) { setRaw(String(value)); setInvalid(false) } }} />{invalid && <span className="small late-text" role="alert">Enter a whole number from {min} to {max}.</span>}</label>
}

/** The visible station can contain an event day and separately authored groups on the same date. */
function GroupDetails(props: Props & { graph: WorkflowMilestoneGraph; groupId: string | null }) {
  const { graph, groupId, onSelect } = props
  const position = groupId && sortedDeadlineGroups(graph).find(item => item.bindings.some(binding => binding.id === groupId))
  return <>
    {position && position.bindings.length > 1 && <label>Deadline rule<select value={groupId ?? ""} onChange={event => onSelect(`group:${event.target.value}`)}>
      {position.bindings.map(binding => <option key={binding.id} value={binding.id}>{binding.label}</option>)}
    </select></label>}
    <DeadlineRuleDetails key={groupId} {...props} />
  </>
}

function DeadlineRuleDetails({ snapshot, graph, groupId, eventDate, onChange, onSelect, onClose, teams }: Props & { graph: WorkflowMilestoneGraph; groupId: string | null }) {
  const group = groupId ? deadlineBinding(graph, groupId) : undefined
  const last = graph.eventDays.at(-1)!.offsetDays
  const [side, setSide] = useState<"before" | "after">(group && group.offsetDays > 0 ? "after" : "before")
  const [days, setDays] = useState(group ? String(group.group?.anchor ? group.relativeOffset : group.offsetDays > 0 ? Math.max(1, group.offsetDays - last) : Math.abs(group.offsetDays)) : "")
  const [deleting, setDeleting] = useState(false)
  const [destinationId, setDestinationId] = useState("")
  const amount = Number(days), valid = days !== "" && Number.isInteger(amount) && amount >= 1 && amount <= 365
  const rule: DeadlineRule = side === "before" ? { offsetDays: -amount } : { offsetDays: amount, anchor: "event-end" }
  const position = group && sortedDeadlineGroups(graph).find(item => item.bindings.some(binding => binding.id === group.id))
  const members = group ? snapshot.steps.filter(step => !isAsuStep(step) && deadlineTaskBinding(graph, step.key)?.id === group.id) : []
  const school = group && position ? snapshot.steps.filter(step => isAsuStep(step) && deadlineGroupOf(graph, step.key)?.id === position.id) : []
  const preview = valid && !group?.fixed ? group ? moveDeadlineGroup(snapshot.steps, graph, group.id, rule) : addDeadlineGroup(graph, rule) : null
  const apply = () => {
    if (!preview || preview.error || !onChange({ ...snapshot, milestoneGraph: preview.graph })) return
    if (!group) {
      const added = preview.graph.deadlineGroups?.at(-1)
      if (added) onSelect(`group:${added.id}`)
    }
  }
  const prettyDate = (offset: number) => fmtLong(addDays(eventDate, offset))
  const nextOffset = side === "after" ? last + amount : -amount
  const destinations = sortedDeadlineGroups(graph).flatMap(item => item.bindings).filter(item => item.id !== groupId)
  const destination = destinations.find(item => item.id === destinationId)
  const clearDelete = () => { setDeleting(false); setDestinationId("") }
  const deleteGroup = () => {
    if (!group) return
    const result = removeDeadlineGroup(snapshot.steps, graph, group.id, destinationId)
    if (!result.error && onChange({ ...snapshot, milestoneGraph: result.graph })) {
      if (destination && members.length) onSelect(`group:${destination.id}`)
      else onClose()
    }
  }
  return <>
    {group?.fixed && <p className="small muted">{prettyDate(group.offsetDays)} · fixed date</p>}
    {!group?.fixed && !deleting && <>
      <label>When<select value={side} onChange={event => setSide(event.target.value as "before" | "after")}>
        <option value="before">Before the event</option><option value="after">After the event</option>
      </select></label>
      <label>Days<input type="number" inputMode="numeric" min={1} max={365} step={1} value={days} aria-invalid={days !== "" && !valid || undefined} onChange={event => setDays(event.target.value)} /></label>
      {group && <p className="small muted">Current date: {prettyDate(group.offsetDays)}.{group.offsetDays > 0 && !group.group?.anchor && graph.eventDays.length > 1 && " This rule counts from Day 1."}</p>}
      {valid && <p className="small muted">Preview: {prettyDate(nextOffset)}. {side === "before" ? "Counts from Day 1." : "Counts from the last day."}</p>}
      {days !== "" && !valid && <p className="small late-text" role="alert">Enter a whole number from 1 to 365 days.</p>}
      {preview?.error && <p className="small late-text" role="alert">{preview.error}</p>}
      {preview?.warning && <p className="small wfb-note warn-text" role="status">{preview.warning}</p>}
      <div className="action-row">
        <button type="button" className="btn small btn-primary" disabled={!preview || !!preview.error || preview.graph === graph} onClick={apply}>{group ? "Move group" : "Add group"}</button>
        {!group && <span className="small muted">{graph.deadlineGroups!.filter(item => item.offsetDays !== 0).length} of {MAX_DEADLINE_GROUPS} custom groups</span>}
      </div>
    </>}
    {!!(members.length + school.length) && <div className="form-stack tight"><span className="small muted">Tasks in this group</span>
      <ul className="wfb-group-tasks">{[...members, ...school].map(step => <li key={step.key}><button type="button" className="link" onClick={() => onSelect(step.key)}>{step.title || "Untitled task"}</button> <span className="small muted">· {teams.find(team => team.id === snapshot.stepTeams[step.key])?.name ?? "No team"}{isAsuStep(step) ? " · school rule" : ""}</span></li>)}</ul>
    </div>}
    {group && !group.fixed && !deleting && <button type="button" className="btn small wfb-danger" onClick={() => setDeleting(true)}>Delete group</button>}
    {group && deleting && <div className="form-stack tight" role="group" aria-label="Confirm group deletion" onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); clearDelete() } }}>
      <strong>Delete {group.label}?</strong>
      {!!members.length && <label>Move tasks to<select value={destinationId} onChange={event => setDestinationId(event.target.value)}>
        <option value="">Choose a deadline</option>{destinations.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
      </select></label>}
      {destination && !!members.length && <p className="small warn-text">{members.length} {members.length === 1 ? "task" : "tasks"}: {prettyDate(group.offsetDays)} → {prettyDate(destination.offsetDays)}.</p>}
      {!!school.length && <p className="small muted">School-rule deadlines keep their dates.</p>}
      <div className="action-row">
        <button type="button" className="btn small wfb-danger" disabled={!!members.length && !destination} onClick={deleteGroup}>Confirm delete group</button>
        <button type="button" className="btn small" autoFocus onClick={clearDelete}>Cancel</button>
      </div>
    </div>}
  </>
}
