import { useEffect, useId, useMemo, useState } from "react"
import type { DemoState, Event, EventDayCount, StepTemplate, WorkflowBranch, WorkflowMilestoneGraph, WorkflowQuestionSetting } from "../../data/types"
import { MAX_STEPS } from "../../engine/workflow"
import { createWorkflowMilestoneGraph, EVENT_DAY_COUNTS, taskCalendarOffset, workflowMilestoneGraphError, workflowMilestoneSteps, WORKFLOW_START, WORKFLOW_DAY_ONE } from "../../engine/workflowMilestones"
import { adoptDeadlineGroups, deadlineBinding, setTaskDeadlineGroup, withDefaultDeadlineGroups } from "../../engine/deadlineGroups"
import { addDays } from "../../lib/dates"
import { useRail } from "../rail/RailContext"
import { customConditionsError, workflowQuestionSettingsError } from "../../engine/eventQuestions"
import { editError, graphError, insertTeamBuilderStep, type BuilderPolicy, type BuilderSnapshot, type BuilderTeam, type CustomCondition } from "./model"
import { addMilestoneBranch, addMilestoneCheck, addMilestoneTask, moveMilestoneTask, moveMilestoneTasks, setMilestoneDayCount, syncMilestoneSnapshot } from "./milestoneCommands"
import { MilestoneWorkflowCanvas } from "./MilestoneWorkflowCanvas"
import { MilestoneDetails } from "./MilestoneDetails"
import { MenuButton } from "../workflowLibrary/MenuButton"
import { ConfirmDialog } from "../workflowLibrary/ConfirmDialog"
import { DeadlineMilestones, DeadlineWorkflowViews, NEW_DEADLINE_GROUP, type DeadlineView } from "./views/DeadlineWorkflowViews"
import { moveTasksToCell, reorderTaskInCell, viewRows } from "./views/deadlineLayout"
import { ownerContext, withTeamOwners } from "./teamOwner"
import { plainTask } from "./pasteTasks"
import { PasteTasksDialog } from "./PasteTasksDialog"
import { ManageConditionsDialog } from "./ManageConditionsDialog"
import "./workflowBuilder.css"
import { sameJson } from "../../lib/sameJson"

export interface WorkflowBuilderProps {
  state: DemoState
  steps: StepTemplate[]
  branches?: WorkflowBranch[]
  stepTeams: Record<string, string>
  graph?: WorkflowMilestoneGraph
  teams: BuilderTeam[]
  policy: BuilderPolicy
  /** The date the canvas previews milestone dates from; Settings uses a date 90 days out, an event its own date. */
  eventDate?: string
  /** Shown as the deadline views' subtitle, e.g. "General event". */
  templateName?: string
  /** The template or run's saved custom questions. */
  customConditions?: CustomCondition[]
  eventQuestionSettings?: WorkflowQuestionSetting[]
  event?: Event
  defaultGroups?: boolean
  onChange: (steps: StepTemplate[], branches: WorkflowBranch[] | undefined, stepTeams: Record<string, string>, graph?: WorkflowMilestoneGraph, customConditions?: CustomCondition[], eventQuestionSettings?: WorkflowQuestionSetting[]) => void | boolean
}

/** Definitions are edited here; the preview never creates executable activity tasks. */
export function WorkflowBuilder({ state, steps, branches, stepTeams, graph: inputGraph, teams, policy, eventDate: initialEventDate, templateName, customConditions, eventQuestionSettings, event, defaultGroups, onChange }: WorkflowBuilderProps) {
  const [selected, setSelected] = useState<string | null>(null)
  const [history, setHistory] = useState<BuilderSnapshot[]>([])
  const [error, setError] = useState<string | null>(null)
  const [connectFrom, setConnectFrom] = useState<string | null>(null)
  const [eventDate, setEventDate] = useState(() => initialEventDate ?? addDays(state.today, 90))
  const lastsId = useId()
  // Bulk assignment: while selectMode is on, canvas task clicks toggle `checked` instead of opening Details.
  const [selectMode, setSelectMode] = useState(false)
  const [checked, setChecked] = useState<Set<string>>(() => new Set())
  const [notice, setNotice] = useState<string | null>(null)
  const [pendingLength, setPendingLength] = useState<{ count: EventDayCount; message: string } | null>(null)
  const [pasting, setPasting] = useState(false)
  const [managingConditions, setManagingConditions] = useState(false)
  const [deadlineView, setDeadlineView] = useState<DeadlineView>("milestones")
  const [chosenTeamIds, setChosenTeamIds] = useState<string[]>([])
  const [deadlineLaneOrder, setDeadlineLaneOrder] = useState<string[]>([])
  const rail = useRail()
  const graph = useMemo(() => {
    const base = inputGraph ?? createWorkflowMilestoneGraph(steps, stepTeams)
    return defaultGroups ? withDefaultDeadlineGroups(base) : base
  }, [inputGraph, steps, stepTeams, defaultGroups])
  const snapshot = useMemo<BuilderSnapshot>(() => ({ steps, branches, stepTeams, milestoneGraph: graph, ...(customConditions ? { customConditions } : {}), ...(eventQuestionSettings ? { eventQuestionSettings } : {}) }), [steps, branches, stepTeams, graph, customConditions, eventQuestionSettings])
  const teamIds = new Set(teams.map(team => team.id))
  const unmapped = steps.filter(step => !teamIds.has(stepTeams[step.key]))
  const step = steps.find(candidate => candidate.key === selected)
  const teamFilter = useMemo(() => {
    const viewTeamIds = new Set(viewRows(snapshot, teams, []).map(row => row.id))
    return chosenTeamIds.filter(id => viewTeamIds.has(id))
  }, [chosenTeamIds, snapshot, teams])
  const owners = useMemo(() => ownerContext(state, teams), [state, teams])
  const commit = (value: BuilderSnapshot): boolean => {
    // New team tasks follow the team default. Explicit owners stay fixed across moves.
    const synced = syncMilestoneSnapshot(snapshot, value)
    const nextGraph = synced.milestoneGraph
    // When editing an old route, new template versions keep authored Waits for links. An existing
    // event also keeps the dependencies of its in-progress tasks as the route becomes display-only.
    const rerouted = nextGraph?.preserveDeadlineAnchors && graph.routeDependencies !== false
      && (!sameJson(graph.spine, nextGraph.spine) || !sameJson(graph.teamBranches, nextGraph.teamBranches))
    let edited = synced
    if (rerouted) {
      edited = { ...synced, milestoneGraph: { ...nextGraph, routeDependencies: false, routeLinksCleared: true } }
      if (event) {
        const keys = new Set(synced.steps.map(step => step.key))
        const oldLinks = new Map(workflowMilestoneSteps(steps, graph).map(item => [item.key, item.dependsOn ?? []]))
        edited.steps = synced.steps.map(item => ({ ...item, dependsOn: [...new Set([...(item.dependsOn ?? []), ...(oldLinks.get(item.key) ?? []).filter(key => keys.has(key))])] }))
      }
    }
    const next = withTeamOwners(snapshot, edited, owners)
    const invalid = graphError(next.steps) ?? customConditionsError(next.customConditions) ?? workflowQuestionSettingsError(next) ?? (next.milestoneGraph ? workflowMilestoneGraphError(next.milestoneGraph, next.steps) ?? graphError(workflowMilestoneSteps(next.steps, next.milestoneGraph)) : "Keep the workflow stations and team branches.")
    if (invalid) { setError(invalid); return false }
    const problem = editError(snapshot, next, policy, state.roles)
    if (problem) { setError(problem); return false }
    if (sameJson(snapshot, next)) return true
    if (onChange(next.steps, next.branches, next.stepTeams, next.milestoneGraph, next.customConditions, next.eventQuestionSettings) === false) return false
    setHistory(previous => [...previous.slice(-29), structuredClone(snapshot)])
    setError(null); setNotice(null)
    return true
  }
  const stopSelect = () => { setSelectMode(false); setChecked(new Set()) }
  const openNode = (key: string) => {
    // Selection belongs to one team branch; choosing anything else ends it.
    if (selectMode && !key.startsWith("branch:")) stopSelect()
    // The new Details mount one render later; clear the previous node's form now so fast typing can never land in it.
    if (key !== selected) rail.setWorkflowDetail(null)
    setSelected(key); setConnectFrom(null); rail.show({ kind: "workflow" })
  }
  const spineIds = new Set(graph.spine)
  const toggleCheck = (key: string) => {
    if (spineIds.has(key) || !steps.some(candidate => candidate.key === key)) return
    setChecked(previous => { const next = new Set(previous); if (next.has(key)) next.delete(key); else next.add(key); return next })
  }
  const startSelect = (branchId?: string) => {
    const branch = graph.teamBranches.find(item => item.id === branchId) ?? graph.teamBranches.find(item => `branch:${item.id}` === selected) ?? graph.teamBranches[0]
    if (!branch) { setError("Choose a team branch first."); return }
    setConnectFrom(null); setError(null); setNotice(null); setChecked(new Set()); setSelectMode(true)
    if (selected !== `branch:${branch.id}`) { setSelected(`branch:${branch.id}`); rail.show({ kind: "workflow" }) }
  }
  const assign = (branchId: string) => {
    const branch = graph.teamBranches.find(item => item.id === branchId)
    if (!branch) return
    const keys = [...checked].filter(key => !branch.stepIds.includes(key) && steps.some(candidate => candidate.key === key))
    if (!keys.length) { stopSelect(); return }
    if (!commit(moveMilestoneTasks(snapshot, keys, branchId))) return
    stopSelect()
    setNotice(`Moved ${keys.length} step${keys.length === 1 ? "" : "s"} to ${teams.find(team => team.id === branch.teamId)?.name ?? "the team branch"}.`)
  }
  useEffect(() => {
    if (!selectMode) return
    // Capture phase so Escape leaves selection before the rail treats it as "close Details". An open menu handles its own Escape.
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || (event.target instanceof Element && event.target.closest("[role=menu]"))) return
      event.preventDefault(); stopSelect()
    }
    window.addEventListener("keydown", escape, true); return () => window.removeEventListener("keydown", escape, true)
  }, [selectMode])
  const select = (key: string) => {
    if (connectFrom) {
      const target = steps.find(candidate => candidate.key === key)
      if (target && commit({ ...snapshot, steps: steps.map(candidate => candidate.key === key ? { ...candidate, dependsOn: [...new Set([...(candidate.dependsOn ?? []), connectFrom])] } : candidate) })) setConnectFrom(null)
      return
    }
    openNode(key)
  }
  const close = () => { stopSelect(); setSelected(null); rail.closeDetail() }
  const insert = (position: "before" | "after") => {
    if (!step) return
    const next = insertTeamBuilderStep(snapshot, step.key, position)
    if (commit(next)) openNode(next.steps[next.steps.length - 1].key)
  }
  useEffect(() => {
    if (!selected || selected === "__new_branch__" || selected === NEW_DEADLINE_GROUP) return
    const exists = steps.some(item => item.key === selected) || graph.spine.includes(selected) || graph.teamBranches.some(item => `branch:${item.id}` === selected) || (selected.startsWith("group:") && deadlineBinding(graph, selected.slice(6)))
    if (!exists) setSelected(WORKFLOW_DAY_ONE)
  }, [selected, steps, graph])
  useEffect(() => {
    if (!selected) { rail.setWorkflowDetail(null); return }
    rail.setWorkflowDetail(<MilestoneDetails key={selected} selected={selected} snapshot={snapshot} state={state} teams={teams} policy={policy} eventDate={eventDate} event={event} onEventDate={setEventDate} onChange={commit} onInsert={insert} onSelect={openNode} onClose={close}
      selectMode={selectMode} checkedCount={checked.size} onStartSelect={startSelect} onAssign={assign} onCancelSelect={stopSelect} onManageConditions={event ? undefined : () => setManagingConditions(true)} onConnect={() => { stopSelect(); setConnectFrom(selected) }} />)
    return () => rail.setWorkflowDetail(null)
  }, [selected, snapshot, state.roles, state.people, state.org.workflowRoleTeams, teams, policy, onChange, eventDate, event, selectMode, checked])

  const addTask = (branchId?: string, check = false) => {
    let base: BuilderSnapshot = snapshot
    const chosenBranch = branchId ?? graph.teamBranches.find(item => item.id === selected?.slice(7) || item.stepIds.includes(selected ?? ""))?.id ?? graph.teamBranches[0]?.id
    let target: string | undefined = chosenBranch
    if (!target && !check) {
      const teamId = teams[0]?.id
      if (!teamId) { setError("Create your organization teams in Teams before adding a team task."); return }
      base = addMilestoneBranch(base, { teamId, fromId: WORKFLOW_START, toId: graph.spine.find(id => id !== WORKFLOW_START) ?? WORKFLOW_DAY_ONE })
      target = base.milestoneGraph?.teamBranches.at(-1)?.id
    }
    let next = check ? addMilestoneCheck(base) : addMilestoneTask(base, target)
    const fresh = next.steps.find(candidate => !steps.some(previous => previous.key === candidate.key))
    // A task added to a team's row starts plain: its team's lead does it (§6a), with no copied condition.
    if (fresh && !check) next = { ...next, steps: next.steps.map(candidate => candidate.key === fresh.key ? plainTask(candidate) : candidate) }
    if (fresh && check && !next.stepTeams[fresh.key] && teams[0]) next = { ...next, stepTeams: { ...next.stepTeams, [fresh.key]: teams[0].id } }
    if (commit(next) && fresh) openNode(fresh.key)
  }
  /** A task added from a deadline view joins that team (its route) and that group in one snapshot, so one Undo removes it. */
  const addGroupTask = (teamId: string, groupId: string) => {
    let base: BuilderSnapshot = snapshot
    let branch = graph.teamBranches.find(item => item.teamId === teamId && item.fromId === WORKFLOW_START) ?? graph.teamBranches.find(item => item.teamId === teamId)
    if (!branch) {
      base = addMilestoneBranch(base, { teamId, fromId: WORKFLOW_START, toId: graph.spine.find(id => id !== WORKFLOW_START) ?? WORKFLOW_DAY_ONE })
      branch = base.milestoneGraph?.teamBranches.at(-1)
    }
    if (!branch) return
    const raw = addMilestoneTask(base, branch.id)
    const fresh = raw.steps.find(candidate => !steps.some(previous => previous.key === candidate.key))
    if (!fresh) return
    const added = { ...raw, steps: raw.steps.map(candidate => candidate.key === fresh.key ? plainTask(candidate) : candidate) }
    const synced = syncMilestoneSnapshot(snapshot, added)
    const placed = setTaskDeadlineGroup(synced.steps, synced.milestoneGraph!, fresh.key, groupId)
    if (commit({ ...synced, milestoneGraph: placed.graph })) openNode(fresh.key)
  }
  const moveDeadlineTask = (keys: string[], teamId: string | null, groupId: string) => {
    const result = moveTasksToCell(snapshot, keys, teamId, groupId)
    setError(result.error)
    setNotice(null)
    if (result.changed && commit(result.snapshot)) setNotice(result.warning)
  }
  const reorderDeadlineTask = (key: string, target: string, before: boolean) => {
    const next = reorderTaskInCell(snapshot, key, target, before)
    if (next !== snapshot && commit(next)) setNotice("Task order saved.")
  }
  const selectDeadlineGroup = (id: string) => openNode(id === NEW_DEADLINE_GROUP ? id : `group:${id}`)
  const adoptGroups = () => {
    const adoption = adoptDeadlineGroups(steps, graph)
    if (!commit({ ...snapshot, steps: adoption.steps, milestoneGraph: adoption.graph })) return
    const count = adoption.moved.length
    setNotice(count ? `Moved ${count} deadline${count === 1 ? "" : "s"} earlier.` : "Deadline groups are ready.")
  }
  const shortenOrExtend = (count: EventDayCount) => {
    const next = setMilestoneDayCount(snapshot, count)
    if (count === graph.eventDays.length) return
    if (next.milestoneGraph?.eventDays.length !== count) { setError("This workflow cannot use that event length."); return }
    const oldLast = graph.eventDays.at(-1)?.offsetDays, newLast = next.milestoneGraph.eventDays.at(-1)?.offsetDays
    const affected = steps.filter(item => taskCalendarOffset(graph, item.key) !== taskCalendarOffset(next.milestoneGraph!, item.key)).length
    const follows = graph.deadlineGroups?.filter(group => group.anchor === "event-end").length ?? 0
    if (graph.deadlineGroups && (affected || (follows && oldLast !== newLast))) {
      const taskNote = affected ? `${affected} task deadline${affected === 1 ? " moves" : "s move"}.` : ""
      const groupNote = follows && oldLast !== newLast ? `${follows} follow-up group${follows === 1 ? " follows" : "s follow"} the new last day.` : ""
      setPendingLength({ count, message: [`Change this workflow to ${count === 1 ? "one day" : `${count} days`}?`, taskNote, groupNote].filter(Boolean).join(" ") })
      return
    }
    commit(next)
  }
  const duration = <div className="wfb-tools">
    <span className="wfb-lasts" id={`${lastsId}-label`}>{initialEventDate ? "Event lasts" : "Usually lasts"}</span>
    <div className="seg" role="group" aria-labelledby={`${lastsId}-label`}>
      {EVENT_DAY_COUNTS.map(count => <button key={count} type="button" aria-pressed={graph.eventDays.length === count} onClick={() => shortenOrExtend(count)}>{count === 1 ? "1 day" : `${count} days`}</button>)}
    </div>
  </div>
  const actions = <>
    {!event && <button type="button" className="btn small" onClick={() => { stopSelect(); setManagingConditions(true) }}>Manage conditions</button>}
    <MenuButton label="Add" items={[
      { label: "Paste tasks", onSelect: () => { stopSelect(); setPasting(true) }, disabled: steps.length >= MAX_STEPS },
      ...(graph.deadlineGroups ? [{ label: "Deadline group", onSelect: () => selectDeadlineGroup(NEW_DEADLINE_GROUP) }] : [
        { label: "Team branch", onSelect: () => openNode("__new_branch__"), disabled: !teams.length || graph.teamBranches.length >= 60 },
      ]),
      { label: "Full check", onSelect: () => addTask(undefined, true), disabled: steps.length >= MAX_STEPS },
    ]} />
    <button type="button" className="btn small" aria-label="Undo edit" disabled={!history.length} onClick={() => {
      const previous = history[history.length - 1]
      if (!previous || onChange(previous.steps, previous.branches, previous.stepTeams, previous.milestoneGraph, previous.customConditions, previous.eventQuestionSettings) === false) return
      setHistory(items => items.slice(0, -1)); setError(null); setNotice(null); setConnectFrom(null); stopSelect()
    }}><span aria-hidden="true">↶</span> Undo</button>
  </>
  return <section className="wfb form-stack" data-testid="workflow-builder" aria-label="Workflow builder">
    {/* The deadline views draw their own frame; a second card around them was the double border (Juanxi 2026-12-12). */}
    <div className={graph.deadlineGroups ? "wfb-stack" : "wfb-card"}>
    {!graph.deadlineGroups && <div className="wfb-toolbar">
      {duration}
      <div className="wfb-tools">
        <button type="button" className="btn small" aria-pressed={selectMode} onClick={() => selectMode ? stopSelect() : startSelect()}>Select steps</button>
        <button type="button" className="btn small btn-primary" disabled={steps.length >= MAX_STEPS} onClick={() => addTask()}>+ Task</button>
        {actions}
      </div>
    </div>}
    {pendingLength && <ConfirmDialog title="Change event length" message={pendingLength.message} confirmLabel="Change length" onCancel={() => setPendingLength(null)} onConfirm={() => {
      if (commit(setMilestoneDayCount(snapshot, pendingLength.count))) setPendingLength(null)
    }} />}
    {error && <p className="small late-text" role="alert">{error}</p>}
    {notice && <p className="small" role="status">{notice}</p>}
    {selectMode && <p className="small wfb-select-hint" role="status">Selecting steps. Press Escape to stop.</p>}
    {connectFrom && <p className="small" role="status">Choose the task that waits for “{steps.find(candidate => candidate.key === connectFrom)?.title}”. <button type="button" className="link" onClick={() => setConnectFrom(null)}>Cancel connection</button></p>}
    {!graph.deadlineGroups && unmapped.length > 0 && <div className="wfb-unassigned" role="status"><span>{unmapped.length} task{unmapped.length === 1 ? " needs" : "s need"} a team:</span>{unmapped.map(candidate => <button type="button" className="link" key={candidate.key} onClick={() => select(candidate.key)}>{candidate.title || "Untitled task"}</button>)}</div>}
    {!graph.deadlineGroups && <div className="wfb-adopt"><span>Deadline groups: merge this workflow's deadlines into up to 8 groups. Deadlines only move earlier; school dates stay.</span><button type="button" className="btn small" onClick={adoptGroups}>Use deadline groups</button></div>}
    {managingConditions && <ManageConditionsDialog snapshot={snapshot} policy={policy} onChange={commit} onClose={() => setManagingConditions(false)} />}
    {pasting && <PasteTasksDialog snapshot={snapshot} teams={teams} forEvent={!!event} selected={selected && steps.some(item => item.key === selected) ? selected : null} onClose={() => setPasting(false)}
      onAdd={(next, keys) => { if (!commit(next)) return false; setNotice(`Added ${keys.length} task${keys.length === 1 ? "" : "s"}.`); return true }} />}
    {graph.deadlineGroups ? <DeadlineWorkflowViews snapshot={snapshot} teams={teams} templateName={templateName} view={deadlineView} onView={setDeadlineView} filter={teamFilter} onFilter={setChosenTeamIds} duration={duration} actions={actions}>
      {deadlineView === "milestones"
        ? <DeadlineMilestones snapshot={snapshot} teams={teams} selected={selected} filter={teamFilter} onSelect={select} onMove={moveDeadlineTask} onReorder={reorderDeadlineTask} onAddTask={addGroupTask} onSelectGroup={selectDeadlineGroup} />
        : <MilestoneWorkflowCanvas mode="deadline" steps={steps} graph={graph} teams={teams} eventDate={eventDate} selected={selected} stepTeams={stepTeams} teamFilter={teamFilter} laneOrder={deadlineLaneOrder} onLaneOrder={setDeadlineLaneOrder}
          onSelect={select} onAddTask={addGroupTask} onMoveToCell={moveDeadlineTask} onReorder={reorderDeadlineTask} onSelectGroup={selectDeadlineGroup} />}
    </DeadlineWorkflowViews>
    : <MilestoneWorkflowCanvas mode="sequence" steps={steps} graph={graph} teams={teams} eventDate={eventDate} selected={selected} selectMode={selectMode} checked={checked} onSelect={select} onToggleCheck={toggleCheck} onAddTask={addTask} onMove={(key, branchId, targetId, before) => commit(moveMilestoneTask(snapshot, key, branchId, targetId, before))} onLaneOrder={milestoneGraph => commit({ ...snapshot, milestoneGraph })} />}
    </div>
  </section>
}
