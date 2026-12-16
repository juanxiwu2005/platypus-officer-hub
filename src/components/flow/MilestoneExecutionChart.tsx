import { useEffect, useMemo, useState } from "react"
import type { DemoState, Node } from "../../data/types"
import type { Forecast } from "../../engine/forecast"
import type { Schedule } from "../../engine/schedule"
import { withDefaultDeadlineGroups } from "../../engine/deadlineGroups"
import { fmtShort } from "../../lib/dates"
import { useRail } from "../rail/RailContext"
import { projectMilestoneExecution } from "./milestoneExecution"
import { DeadlineExecutionView } from "./DeadlineExecutionView"
import { currentRunTeams } from "../../data/workflowTeamSettings"
import { getWorkflowTemplate, hasUnsavedWorkflowChanges } from "../../data/workflowTemplates"
import { usePresetWorkflowTemplates } from "../../data/usePresetWorkflowTemplates"
import "../workflowBuilder/lane-editor.css"
import "./milestoneExecution.css"

interface Props { state: DemoState; sched: Schedule; forecast: Forecast; eventId: string; selectedId: string | null; onSelect: (id: string) => void }

/**
 * Juanxi 2026-12-12: an activity reads the same as Settings → Workflow → Milestones, whatever version it was made from.
 * Settings shows a version saved before deadline groups with the default groups (WorkflowBuilder `defaultGroups`), so
 * the activity does the same here. Display only: each task keeps its own due date, and nothing is written back.
 */
export function MilestoneExecutionChart({ state, sched, forecast, eventId, selectedId, onSelect }: Props) {
  usePresetWorkflowTemplates()
  const event = state.events.find(item => item.id === eventId)
  // Team names and colours as the club has them now; a team deleted since keeps the event's own name (REVIEW §3 finding 4).
  const projection = useMemo(() => {
    const p = event ? projectMilestoneExecution(event, state.nodes) : null
    return p ? { ...p, teams: currentRunTeams(state, p.teams), graph: p.graph ? withDefaultDeadlineGroups(p.graph) : null } : null
  }, [event, state.nodes, state.org.workflowTeams])
  const [dayId, setDayId] = useState<string | null>(null)
  const rail = useRail()
  const day = projection?.graph?.eventDays.find(item => item.id === dayId)
  useEffect(() => {
    if (!day || !event || !projection) return
    const date = projection.dates[day.id]
    rail.setWorkflowDetail(<section className="form-stack" data-testid="execution-milestone-details" aria-label="Event day details">
      <header className="action-row"><h3>{day.title}</h3><button type="button" className="btn small" onClick={() => { setDayId(null); rail.closeDetail() }}>Close</button></header>
      <p className="small muted">Event day · fixed date</p>
      <p>{event.name}</p>
      {date && <p>Event date <strong><time dateTime={date}>{fmtShort(date)}</time></strong></p>}
      {day.details && <p>{day.details}</p>}
      <p className="small muted">From {event.workflowRun?.templateName} · v{event.workflowRun?.templateVersion}</p>
    </section>)
    return () => rail.setWorkflowDetail(null)
  }, [day, event, projection, rail.setWorkflowDetail])
  if (!event || !projection) return null
  const selectTask = (node: Node) => { setDayId(null); onSelect(node.id) }
  const run = event.workflowRun, template = run ? getWorkflowTemplate(state, run.templateId) : undefined
  const latest = template?.versions.at(-1)
  // Juanxi 2026-12-12: a newer workflow in Settings does not change an activity that already exists; say so here.
  const versionNote = run && template && !template.archivedOn && (latest && latest.version > run.templateVersion
    ? `Settings now has Version ${latest.version} of ${latest.name}. This event keeps Version ${run.templateVersion}, the version it was made with. New events use Version ${latest.version}.`
    : hasUnsavedWorkflowChanges(template) ? `Settings has unsaved changes to ${run.templateName}. This event uses Version ${run.templateVersion}. Press Save version in Settings to use the changes for new events.` : null)
  return <div className="mxe" data-testid="milestone-execution-chart">
    <div className="mxe-legend small" aria-label="Legend"><span><i className="mxe-key" aria-hidden="true" />Not started</span><span><i className="mxe-key is-done" aria-hidden="true" />Done</span><span><i className="mxe-key is-risk" aria-hidden="true" />At risk</span><span><span className="late-text">Red date</span> means work should have started</span></div>
    {versionNote && <p className="small muted mxe-version-note" role="note" data-testid="execution-version-note">{versionNote}</p>}
    <DeadlineExecutionView state={state} sched={sched} forecast={forecast} event={event} projection={projection} selectedId={dayId ? null : selectedId} onSelect={selectTask} selectedDayId={dayId} onEventDay={id => { setDayId(id); rail.show({ kind: "workflow" }) }} />
    {!!projection.issues.length && <div role="status">{projection.issues.map(issue => <p className="small muted" key={issue}>{issue}</p>)}</div>}
    {!!projection.unplaced.length && <section className="mxe-unplaced" aria-label="Tasks not on the chart">{projection.unplaced.map(node => <button type="button" className="btn small" data-task-id={node.id} key={node.id} onClick={() => selectTask(node)}>{node.title}</button>)}</section>}
  </div>
}
