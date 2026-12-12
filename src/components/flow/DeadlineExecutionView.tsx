import { useState } from "react"
import type { DemoState, Event, Node } from "../../data/types"
import type { Forecast } from "../../engine/forecast"
import type { Schedule } from "../../engine/schedule"
import { isAsuStep } from "../../engine/workflowPolicy"
import { addDays, fmtShort } from "../../lib/dates"
import { nodeStop } from "../../lib/phases"
import { isAtRisk } from "../../lib/nextUp"
import { firstName } from "../../pages/helpers"
import { statusStyles } from "../ui"
import { cellId, milestoneSections } from "../workflowBuilder/views/deadlineLayout"
import { openDeadlineGroups, type MilestoneExecutionProjection } from "./milestoneExecution"

interface Props {
  state: DemoState
  sched: Schedule
  forecast: Forecast
  event: Event
  projection: MilestoneExecutionProjection
  selectedId: string | null
  onSelect: (node: Node) => void
  /** An event day opens its details (fixed date and description) in the side panel. */
  onEventDay?: (eventDayId: string) => void
  selectedDayId?: string | null
}

// Juanxi 2026-12-12: three states only (not started, done, at risk). A task whose start date has come and that is not
// done shows its date in red instead of a separate state. Conditional steps chosen for the event are ordinary tasks here.
const STATUS_KEY: Record<string, string> = { done: "is-done", risk: "is-risk" }

/**
 * Juanxi 2026-12-11: an event made from a deadline-group workflow reads the same as Settings → Workflow → Milestones.
 * The groups, team blocks and task order come from the same projection (milestoneSections); each task is the event's
 * real task, with its status, owner and due date. Read only: changes happen in the task panel or in Settings.
 */
export function DeadlineExecutionView({ state, sched, forecast, event, projection, selectedId, onSelect, onEventDay, selectedDayId }: Props) {
  // What the person opened or folded; every other block follows the default window around today.
  const [chosen, setChosen] = useState<ReadonlyMap<string, boolean>>(new Map())
  const graph = projection.graph
  if (!graph?.deadlineGroups) return null
  const snapshot = { steps: projection.steps, branches: event.workflowBranches, stepTeams: event.workflowRun?.snapshot.teamMap?.stepTeams ?? {}, milestoneGraph: graph }
  const sections = milestoneSections(snapshot, projection.teams, [])
  const byKey = new Map(projection.steps.map(step => [step.key, step]))
  const styles = statusStyles(state)
  const blockIds = sections.flatMap(({ column, blocks }) => blocks.map(block => cellId(block.row.id, column.group.id)))
  const isDone = (key: string) => projection.nodeByStep.get(key)?.status === "done"
  const openGroups = openDeadlineGroups(sections.filter(({ blocks }) => blocks.length > 0).map(({ column, blocks }) => ({
    id: column.group.id,
    date: addDays(event.date, column.group.offsetDays),
    unfinished: blocks.some(block => block.stepKeys.some(key => !isDone(key))),
  })), state.today)
  const selectedBlocks = new Set(sections.flatMap(({ column, blocks }) => blocks
    .filter(block => block.stepKeys.some(key => projection.nodeByStep.get(key)?.id === selectedId))
    .map(block => cellId(block.row.id, column.group.id))))
  const isOpen = (id: string, groupId: string) => chosen.get(id) ?? (openGroups.has(groupId) || selectedBlocks.has(id))
  const allOpen = sections.every(({ column, blocks }) => blocks.every(block => isOpen(cellId(block.row.id, column.group.id), column.group.id)))
  const toggle = (id: string, groupId: string) => setChosen(previous => new Map(previous).set(id, !isOpen(id, groupId)))
  const setAll = (open: boolean) => setChosen(new Map(blockIds.map(id => [id, open])))

  return <section className="wfdv mxe-ms" aria-label="Activity workflow by deadline" data-testid="deadline-execution-view">
    <header className="wfdv-head">
      <div className="wfdv-heading"><h3 className="wfdv-title">Workflow</h3><p className="wfdv-sub">{event.workflowRun?.templateName} · v{event.workflowRun?.templateVersion} · {projection.steps.length} {projection.steps.length === 1 ? "task" : "tasks"}</p></div>
      {blockIds.length > 0 && <button type="button" className="btn small" onClick={() => setAll(!allOpen)}>{allOpen ? "Collapse all" : "Expand all"}</button>}
    </header>
    <ol className="wfdv-ms">{sections.map(({ column, blocks }) => {
      const groupId = column.group.id, date = addDays(event.date, column.group.offsetDays)
      const dayId = column.eventDay ? column.group.bindings.find(binding => binding.fixed)?.eventDayId : undefined
      const dayIndex = dayId ? graph.eventDays.findIndex(day => day.id === dayId) : -1
      // Event days always show, as in Settings, so every day of the event has its date; empty deadline groups do not.
      if (!blocks.length && dayIndex < 0) return null
      const label = <><span>{column.label}</span><time dateTime={date}>{fmtShort(date)}</time></>
      return <li key={groupId} className={`wfdv-ms-group${column.eventDay ? " is-event-day" : ""}`} data-testid={`execution-group-${groupId}`}>
        {dayIndex >= 0 && onEventDay
          ? <button type="button" className="wfdv-ms-label mxe-ms-label mxe-ms-day" data-testid={`flow-event-day-${dayIndex + 1}`} aria-pressed={selectedDayId === dayId} aria-label={`View ${graph.eventDays[dayIndex].title}, ${fmtShort(date)}`} onClick={() => onEventDay(dayId!)}>{label}</button>
          : <p className="wfdv-ms-label mxe-ms-label">{label}</p>}
        <div className="wfdv-ms-blocks">{blocks.map(({ row, stepKeys }) => {
          const id = cellId(row.id, groupId), open = isOpen(id, groupId), count = stepKeys.length
          return <section key={row.id} className={`wfdv-block wfx-tone-${row.tone}`} data-testid={`execution-block-${row.id}-${groupId}`}>
            <button type="button" className="wfdv-block-head" aria-expanded={open} onClick={() => toggle(id, groupId)}><span className="wfdv-team">{row.name}</span><span className="wfdv-count">{count} {count === 1 ? "task" : "tasks"}</span></button>
            {open && <ul className="wfdv-block-tasks">{stepKeys.map(key => {
              const node = projection.nodeByStep.get(key), step = byKey.get(key)
              if (!node || !step) return null
              const plan = sched.nodes[node.id]
              const status = nodeStop(node, state.today, isAtRisk(state, sched, forecast, node))
              const late = status !== "done" && (node.latestStart ?? "9999") <= state.today
              const owner = state.people.find(person => person.id === node.ownerId)?.name ?? "No owner"
              return <li key={key}>
                <button type="button" className={`wfdv-item mxe-ms-task${status === "done" ? " is-done" : ""}`} data-testid={`flow-node-${node.stepKey ?? node.id}`} data-task-id={node.id} data-step-id={key} aria-pressed={selectedId === node.id}
                  aria-label={`${node.title}. ${styles[node.status].label}.${status === "risk" ? " At risk." : ""}{late ? " Start date has passed." : ""} Owner ${owner}. Due ${plan ? fmtShort(plan.club) : "pending"}.`} onClick={() => onSelect(node)}>
                  <i className={`mxe-key ${STATUS_KEY[status] ?? ""}`} aria-hidden="true" />
                  <span className="wfdv-task-title">{node.title}</span>
                  {isAsuStep(step) && <span className="wfdv-tag">ASU</span>}
                  <span className="mxe-ms-meta">{firstName(state, node.ownerId)}{plan && <> · <span className={late ? "mxe-ms-date is-late" : "mxe-ms-date"} data-testid="execution-task-date">{fmtShort(plan.club)}</span></>}</span>
                </button>
              </li>
            })}</ul>}
          </section>
        })}</div>
      </li>
    })}</ol>
  </section>
}
