import { useCallback, useMemo, useState } from "react"
import { useStore } from "../../data/store"
import { runFlowEditError, type RunFlowDefinition } from "../../data/runFlow"
import { createWorkflowMilestoneGraph } from "../../engine/workflowMilestones"
import { WorkflowBuilder, type WorkflowBuilderProps } from "../workflowBuilder/WorkflowBuilder"
import { runMilestoneGraph } from "./milestoneExecution"
import { currentRunTeams } from "../../data/workflowTeamSettings"

/**
 * Edit flow for an event made from a saved workflow template (Juanxi 2026-11-28). It is the Settings → Workflow editor,
 * opened on this event's own copy of the workflow; every change is saved to the event at once (editRunFlow), so the
 * chart shows it after Done editing. The saved template in Settings is not changed. Loaded only when Edit flow opens.
 */
export function RunFlowEditor({ eventId }: { eventId: string }) {
  const { state, tryDispatch, getState } = useStore()
  const [error, setError] = useState("")
  const event = state.events.find(item => item.id === eventId)
  const snapshot = event?.workflowRun?.snapshot
  const savedTeams = snapshot?.teams
  const teams = useMemo(() => savedTeams ? currentRunTeams({ org: state.org }, savedTeams) : [], [state.org, savedTeams])
  const save = useCallback<WorkflowBuilderProps["onChange"]>((steps, _branches, stepTeams, graph = createWorkflowMilestoneGraph(steps, stepTeams)) => {
    const definition: RunFlowDefinition = { steps, stepTeams, graph }
    const problem = runFlowEditError(getState(), eventId, definition)
    if (problem) { setError(problem); return false }
    const saved = tryDispatch({ type: "editRunFlow", eventId, definition })
    setError(saved ? "" : "Could not save this change. Try again.")
    return saved
  }, [eventId, getState, tryDispatch])
  if (!event || !snapshot) return null
  return <div className="form-stack" data-testid="run-flow-editor">
    <p className="small muted">Changes apply to this event only.</p>
    {error && <p className="small late-text" role="alert">{error}</p>}
    <WorkflowBuilder defaultGroups state={state} steps={snapshot.steps} branches={snapshot.branches} stepTeams={snapshot.teamMap?.stepTeams ?? {}} teams={teams} policy={snapshot.kind} graph={runMilestoneGraph(snapshot)} eventDate={event.date} templateName={snapshot.name} customConditions={snapshot.customConditions} event={event} onChange={save} />
  </div>
}
