import { useEffect, useId, useMemo, useState } from "react"
import type { DemoState, StepTemplate, WorkflowMilestoneGraph } from "../../data/types"
import { roleLabels } from "../../data/structure"
import { officers } from "../../data/permissions"
import { isAsuStep } from "../../engine/workflowPolicy"
import { EVENT_STEPS } from "../../engine/playbooks"
import { branchConditions, conditionLabel, placementOf, resolveBranches } from "../../engine/workflowBranches"
import { workflowStepKind } from "../../engine/workflowStepKind"
import { taskCalendarOffset, workflowMilestoneDates, workflowMilestoneTaskDate, WORKFLOW_START, WORKFLOW_DONE } from "../../engine/workflowMilestones"
import { addDeadlineGroup, deadlineConflicts, deadlineGroupLabel, deadlineGroupOf, MAX_DEADLINE_GROUPS, moveDeadlineGroup, removeDeadlineGroup, setTaskDeadlineGroup, sortedDeadlineGroups } from "../../engine/deadlineGroups"
import { customConditionsError } from "../../engine/eventQuestions"
import { addDays, fmtLong } from "../../lib/dates"
import { WorkflowEffortInput } from "../setup/WorkflowEffortInput"
import { builderDeletionReason, deleteBuilderStep, type BuilderPolicy, type BuilderSnapshot, type BuilderTeam } from "./model"
import { addMilestoneBranch, assignMilestoneBranchTeam, moveMilestoneTask, setMilestoneTaskTeam } from "./milestoneCommands"
import { ownerContext, ownerGroups, ownerOptionLabel, teamDefaultOwner } from "./teamOwner"
import { waitOptions, WORKFLOW_DEPENDENCIES_VISIBLE } from "./waitsFor"
import { WaitsForCombobox } from "./WaitsForCombobox"

interface Props {
  selected: string; snapshot: BuilderSnapshot; state: DemoState; teams: BuilderTeam[]; policy: BuilderPolicy; eventDate: string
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
  const group = graph.deadlineGroups?.find(item => `group:${item.id}` === selected)
  const newGroup = selected === "__new_group__" && !!graph.deadlineGroups
  const heading = step ? "Task details" : newGroup ? "New deadline group" : group ? `Deadline ${deadlineGroupLabel(group.offsetDays)}` : selected === "__new_branch__" ? "Add team branch" : branch ? branchTeam ? `${branchTeam.name} path` : "Team branch" : day ? "Event day" : "Workflow station"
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

function TaskDetails({ step, graph, snapshot, state, teams, policy, eventDate, onChange, onInsert, onClose, onConnect }: Props & { step: StepTemplate; graph: WorkflowMilestoneGraph }) {
  const { steps, branches } = snapshot
  const [deadlineNote, setDeadlineNote] = useState<{ text: string; error: boolean } | null>(null)
  const patch = (value: Partial<StepTemplate>) => onChange({ ...snapshot, steps: steps.map(item => item.key === step.key ? { ...item, ...value } : item) })
  const locked = isAsuStep(step), cannotDelete = builderDeletionReason(step, policy, steps)
  // A step that came with the preset can be brought back by Versions → Restore Platypus preset.
  const restorable = policy === "standard" && !cannotDelete && !step.custom && EVENT_STEPS.some(original => original.key === step.key)
  const route = graph.teamBranches.find(item => item.stepIds.includes(step.key)), anchor = graph.taskAnchors[step.key]
  const anchorPatch = (value: Partial<typeof anchor>) => onChange({ ...snapshot, milestoneGraph: { ...graph, taskAnchors: { ...graph.taskAnchors, [step.key]: { ...anchor, ...value } } } })
  const due = workflowMilestoneTaskDate(graph, step.key, eventDate)
  const teamId = (graph.deadlineGroups ? snapshot.stepTeams[step.key] : route?.teamId ?? snapshot.stepTeams[step.key]) ?? ""
  const groups = graph.deadlineGroups ? sortedDeadlineGroups(graph) : null, group = deadlineGroupOf(graph, step.key)
  const owners = ownerContext(state, teams), teamDefault = teamDefaultOwner(owners, teamId || undefined)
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
      {teams.length ? <div className="wfb-pills" role="group" aria-label="Team">{teams.map(team => <button type="button" className="chip" key={team.id} aria-pressed={team.id === teamId} onClick={() => { if (team.id !== teamId) onChange(setMilestoneTaskTeam(snapshot, step.key, team.id)) }}>{team.name}</button>)}</div>
        : <p className="small muted">Create your club's teams in People &amp; teams first.</p>}
    </div>
    <div className="form-stack tight">
      <span className="small muted" aria-hidden="true">Deadline</span>
      {groups ? <>
        <div className="wfb-pills" role="group" aria-label="Deadline">{groups.map(item => <button type="button" className="chip" key={item.id} disabled={locked} aria-pressed={item.id === group?.id} onClick={() => { if (item.id !== group?.id) chooseGroup(item.id) }}>{deadlineGroupLabel(item.offsetDays)}</button>)}</div>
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
      <label>Who does it<select value={step.ownerRoleId ?? ""} onChange={event => { const role = state.roles.find(candidate => candidate.id === event.target.value); patch({ ownerRoleId: role?.id ?? null, ...(role ? { fn: role.fn } : {}) }) }}>
        {!step.ownerRoleId && <option value="">Not set</option>}
        {!listedOwner && <option value={step.ownerRoleId!}>{ownerOptionLabel(state, step.ownerRoleId!, ownerLabels)}</option>}
        {ownerOptions.map(item => <optgroup key={item.label} label={item.label}>{item.roleIds.map(roleId => <option key={roleId} value={roleId}>{ownerOptionLabel(state, roleId, ownerLabels)}</option>)}</optgroup>)}
      </select></label>
      {teamId && !teamDefault.hasLead && step.ownerRoleId === teamDefault.roleId && <p className="small muted"><span className="tag warn">No lead set</span> This team has no lead, so its first role does the task.</p>}
    </div>
    <WorkflowEffortInput value={step.estDays} onCommit={patch} />
    {WORKFLOW_DEPENDENCIES_VISIBLE && <WaitsForFields step={step} graph={graph} snapshot={snapshot} teams={teams} eventDate={eventDate} patch={patch} />}
    <ConditionField step={step} snapshot={snapshot} policy={policy} locked={locked} onChange={onChange} />
    <details className="wfb-advanced">
      <summary>Advanced</summary>
      <div className="form-stack">
        <label>Step type<select value={workflowStepKind(step, branches)} onChange={event => patch({ stepKind: event.target.value as "core" | "situation" })}><option value="core">Core event step</option><option value="situation">Situation-based step</option></select></label>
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

const NEW_CONDITION = "__new_condition__"
/** Preset tasks whose condition the school process fixes. */
const FIXED_CONDITION_KEYS = ["finalcheck", "checkin", "headcount"]

/**
 * "Create this task" (DECISIONS §11.15): Always, or Only if … one condition. The conditions are the workflow's situations
 * (business branches such as Speaker, stored as the task's placement) and, where the editor may author them, the template's own
 * yes/no questions (stored as `customCond`; New event asks them and creates the task only on yes). One choice replaces the
 * former "Required when" and "Only if the event has" fields; stored data keeps both shapes, so nothing needs migrating.
 */
function ConditionField({ step, snapshot, policy, locked, onChange }: { step: StepTemplate; snapshot: BuilderSnapshot; policy: BuilderPolicy; locked: boolean; onChange: (next: BuilderSnapshot) => boolean }) {
  const { steps, branches } = snapshot
  const fieldId = useId()
  const [adding, setAdding] = useState(false), [label, setLabel] = useState(""), [error, setError] = useState<string | null>(null)
  const definitions = resolveBranches(steps, branches).filter(item => policy === "standard" || branches?.some(authored => authored.id === item.id) || steps.some(candidate => placementOf(candidate).branchId === item.id))
  const situations = definitions.filter(item => item.id !== "main")
  const custom = snapshot.customConditions
  const fixed = locked || (policy === "standard" && FIXED_CONDITION_KEYS.includes(step.key))
  const placement = placementOf(step)
  const value = step.customCond && custom?.some(item => item.id === step.customCond) ? `custom:${step.customCond}` : placement.branchId !== "main" ? `branch:${placement.branchId}` : ""
  const business = definitions.find(item => item.id === placement.branchId && item.id !== "main")
  /** One snapshot per choice: the placement and the custom condition change together, so one Undo reverts both. */
  const choose = (next: string, conditions = custom) => {
    const branchId = next.startsWith("branch:") ? next.slice(7) : "main", customId = next.startsWith("custom:") ? next.slice(7) : undefined
    const definition = definitions.find(item => item.id === branchId)
    return onChange({
      ...snapshot, ...(conditions ? { customConditions: conditions } : {}),
      steps: steps.map(item => {
        if (item.key !== step.key) return item
        const { customCond: _drop, ...rest } = item
        void _drop
        return { ...rest, placement: { branchId, order: placementOf(item).order }, ...(definition ? { phase: definition.side === "after_event" ? "close" as const : "prepare" as const } : {}), ...(customId ? { customCond: customId } : {}) }
      }),
    })
  }
  const firstChoice = situations[0] ? `branch:${situations[0].id}` : custom?.[0] ? `custom:${custom[0].id}` : null
  const add = () => {
    const list = custom ?? []
    let n = list.length + 1
    while (list.some(item => item.id === `cc-${n}`)) n++
    const next = [...list, { id: `cc-${n}`, label: label.trim() }], problem = customConditionsError(next)
    if (problem) { setError(problem); return }
    if (choose(`custom:cc-${n}`, next)) { setAdding(false); setLabel(""); setError(null) }
  }
  const currentCustom = custom?.find(item => item.id === step.customCond)
  const unused = currentCustom && !steps.some(item => item.key !== step.key && item.customCond === currentCustom.id)
  const ifMode = !!value || adding
  return <div className="form-stack tight">
    <span className="small muted" id={`${fieldId}-label`}>Create this task</span>
    <div className="wfb-pills" role="group" aria-labelledby={`${fieldId}-label`}>
      <button type="button" className="chip" disabled={fixed} aria-pressed={!ifMode} onClick={() => { setAdding(false); setError(null); if (value) choose("") }}>Always</button>
      <button type="button" className="chip" disabled={fixed || (!firstChoice && !custom)} aria-pressed={ifMode} onClick={() => { if (ifMode) return; if (firstChoice) choose(firstChoice); else setAdding(true) }}>Only if …</button>
    </div>
    {ifMode && <label className="sr-only" htmlFor={`${fieldId}-cond`}>Only if</label>}
    {ifMode && <select id={`${fieldId}-cond`} disabled={fixed} value={adding ? NEW_CONDITION : value} onChange={event => {
      const next = event.target.value
      if (next === NEW_CONDITION) { setAdding(true); setError(null); return }
      setAdding(false); choose(next)
    }}>
      {adding && !value && <option value={NEW_CONDITION} disabled>Choose a condition</option>}
      {situations.map(item => <option key={item.id} value={`branch:${item.id}`}>{item.title}</option>)}
      {custom?.map(item => <option key={item.id} value={`custom:${item.id}`}>{item.label}</option>)}
      {custom && <option value={NEW_CONDITION}>+ New condition…</option>}
    </select>}
    {adding && <div className="action-row">
      <label className="sr-only" htmlFor={`wfb-condition-${step.key}`}>New condition name</label>
      <input id={`wfb-condition-${step.key}`} aria-label="New condition name" maxLength={60} placeholder="e.g. Livestream" value={label} onChange={event => setLabel(event.target.value)} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); add() } }} />
      <button type="button" className="btn small btn-primary" disabled={!label.trim()} onClick={add}>Add condition</button>
      <button type="button" className="btn small" onClick={() => { setAdding(false); setLabel(""); setError(null) }}>Cancel</button>
    </div>}
    {error && <p className="small late-text" role="alert">{error}</p>}
    {business && branchConditions(business).length > 0 && !currentCustom && <p className="small muted">Included when: {branchConditions(business).map(conditionLabel).join(", ")}.</p>}
    {currentCustom && <p className="small muted">New event asks “{currentCustom.label}?” and creates this task only on yes.</p>}
    {unused && custom && <button type="button" className="link small" onClick={() => choose("", custom.filter(item => item.id !== currentCustom.id))}>Delete condition “{currentCustom.label}”</button>}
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

/**
 * One deadline group (or a new one). Moving earlier needs no warning; later says how much time its tasks lose and how many
 * Waits for links would then point the wrong way. ASU tasks keep their rule dates. At most 8 groups; the event day is fixed.
 */
function GroupDetails({ snapshot, graph, groupId, eventDate, onChange, onSelect, teams }: Props & { graph: WorkflowMilestoneGraph; groupId: string | null }) {
  const group = graph.deadlineGroups!.find(item => item.id === groupId)
  const [days, setDays] = useState(group ? String(Math.abs(group.offsetDays)) : "")
  const [side, setSide] = useState<"before" | "after">(group && group.offsetDays > 0 ? "after" : "before")
  const [message, setMessage] = useState<string | null>(null)
  const amount = Number(days), valid = days !== "" && Number.isInteger(amount) && amount >= 1 && amount <= 365
  const offset = side === "before" ? -amount : amount
  const members = group ? snapshot.steps.filter(step => deadlineGroupOf(graph, step.key)?.id === group.id) : []
  const preview = !valid ? null : group ? moveDeadlineGroup(snapshot.steps, graph, group.id, offset) : addDeadlineGroup(graph, offset)
  const moreConflicts = WORKFLOW_DEPENDENCIES_VISIBLE && preview && !preview.error ? deadlineConflicts(snapshot.steps, preview.graph).length - deadlineConflicts(snapshot.steps, graph).length : 0
  const earlier = !!group && valid && offset < group.offsetDays
  const apply = () => {
    if (!preview || preview.error) return
    if (!onChange({ ...snapshot, milestoneGraph: preview.graph })) return
    setMessage(preview.warning)
    const added = !group && preview.graph.deadlineGroups!.find(item => item.offsetDays === offset)
    if (added) onSelect(`group:${added.id}`)
  }
  const teamName = (key: string) => teams.find(team => team.id === snapshot.stepTeams[key])?.name ?? "No team"
  return <>
    {group?.offsetDays === 0 ? <p className="small muted">The event day is fixed. Every other group counts from it.</p> : <>
      <div className="form-stack tight">
        <span className="small muted" aria-hidden="true">When</span>
        <div className="wfb-group-when">
          <label className="sr-only" htmlFor="wfb-group-days">Days</label>
          <input id="wfb-group-days" type="number" inputMode="numeric" min={1} max={365} step={1} value={days} aria-invalid={days !== "" && !valid || undefined} onChange={event => { setDays(event.target.value); setMessage(null) }} />
          <span>days</span>
          <div className="wfb-pills" role="group" aria-label="Before or after the event">
            {(["before", "after"] as const).map(value => <button key={value} type="button" className="chip" aria-pressed={side === value} onClick={() => { setSide(value); setMessage(null) }}>{value}</button>)}
          </div>
        </div>
      </div>
      {!valid && days !== "" && <p className="small late-text" role="alert">Enter a whole number from 1 to 365.</p>}
      {preview?.error && <p className="small late-text" role="alert">{preview.error}</p>}
      {preview && !preview.error && preview.warning && <p className="small wfb-note warn-text" role="status">{preview.warning}</p>}
      {earlier && !preview?.error && <p className="small muted">Earlier gives these tasks more time.</p>}
      {moreConflicts > 0 && <p className="small wfb-note warn-text">{moreConflicts} more Waits for link{moreConflicts === 1 ? "" : "s"} would point to a later deadline.</p>}
      <div className="action-row">
        <button type="button" className="btn small btn-primary" disabled={!preview || !!preview.error || (!!group && offset === group.offsetDays)} onClick={apply}>{group ? "Move group" : "Add group"}</button>
        <span className="small muted">{graph.deadlineGroups!.length} of {MAX_DEADLINE_GROUPS} groups</span>
      </div>
      {message && <p className="small" role="status">{message}</p>}
    </>}
    {group && <p className="small muted">{fmtLong(addDays(workflowMilestoneDates(graph, eventDate)[graph.eventDays[0].id] ?? eventDate, group.offsetDays))} for the preview event date.</p>}
    {group && !!members.length && <div className="form-stack tight"><span className="small muted">Tasks in this group</span><ul className="wfb-group-tasks">{members.map(step => <li key={step.key}><button type="button" className="link" onClick={() => onSelect(step.key)}>{step.title || "Untitled task"}</button> <span className="small muted">· {teamName(step.key)}{isAsuStep(step) ? " · school rule" : ""}</span></li>)}</ul></div>}
    {group && group.offsetDays !== 0 && !members.length && <button type="button" className="btn small wfb-danger" onClick={() => { const result = removeDeadlineGroup(snapshot.steps, graph, group.id); if (!result.error && onChange({ ...snapshot, milestoneGraph: result.graph })) onSelect("__event__") }}>Remove empty group</button>}
  </>
}

