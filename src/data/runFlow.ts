import type { DemoState, Node, StepTemplate, WorkflowMilestoneGraph } from "./types"
import { buildEventNodes, stepsFor } from "../engine/playbooks"
import { generationSteps } from "../engine/eventQuestions"
import { applySchedule, topoOrder } from "../engine/schedule"
import { withDefaultDeadlineGroups } from "../engine/deadlineGroups"
import { createDisplayMilestoneGraph, workflowMilestoneGraphError } from "../engine/workflowMilestones"
import { isAsuStep } from "../engine/workflowPolicy"
import { resolveBranches, scopeKey } from "../engine/workflowBranches"
import { sameJson } from "../lib/sameJson"
import { cannotDelete } from "../lib/flowEdit"
import { MAX_STEPS } from "../engine/workflow"
import { retainedRuleError, workflowTemplateDraftError } from "./workflowTemplates"
import { resolveTeamTaskOwners } from "./teamTaskOwner"
import { holdsSeat } from "./seats"
import { lazyActions } from "./lazyActions"

/**
 * Edit flow for an event made from a saved workflow template (Juanxi 2026-11-28: template events need Edit flow too).
 * Plan opens the same editor Settings uses, on this event's own copy of the workflow (`workflowRun.snapshot`), so the
 * event's chart keeps the Settings look and shows every edit. The template itself is never changed.
 *
 * Saving rebuilds the event's task structure from the edited copy and keeps every task's work: a task that stays keeps
 * its id, owner, status, notes, links and dates set by people. Definition changes apply to its title, team, branch, timing
 * and authored prerequisites, keeping independent live dependency edits. A new step becomes a new task. A step taken out removes
 * its task, unless the task has work on it or an ASU rule needs it.
 */
export interface RunFlowDefinition { steps: StepTemplate[]; stepTeams: Record<string, string>; graph: WorkflowMilestoneGraph }

/** The fields Edit flow may change on a task that stays. Everything else on the task is work and is kept. */
const STRUCTURE = ["title", "stepKind", "placement", "startPolicy", "cond", "phase", "fn", "dependsOn", "tier", "estDays", "anchor", "ruleIds", "why", "source", "teamId"] as const

const hasWork = (node: Node) => node.status === "done" || node.status === "in_progress" || node.status === "waiting" || node.status === "blocked" || !!node.taskWork?.files.length || !!node.taskWork?.drafts.length || !!node.taskWork?.submissions.length || !!node.externalLinks?.length || !!node.draftLink

/** Why this edit cannot be saved, in words for the person; null when it can. */
export function runFlowEditError(state: DemoState, eventId: string, def: RunFlowDefinition): string | null {
  return planRunFlowEdit(state, eventId, def).error
}

export function editRunFlow(state: DemoState, eventId: string, def: RunFlowDefinition): DemoState {
  const plan = planRunFlowEdit(state, eventId, def)
  if (plan.error || !plan.next) return state
  return plan.next
}

function planRunFlowEdit(state: DemoState, eventId: string, def: RunFlowDefinition): { error: string | null; next?: DemoState } {
  const fail = (error: string) => ({ error })
  const event = state.events.find(candidate => candidate.id === eventId)
  const run = event?.workflowRun
  if (!event || !run) return fail("This event was not made from a saved workflow.")
  if (!def || !Array.isArray(def.steps) || !def.graph || typeof def.stepTeams !== "object" || def.stepTeams === null) return fail("The edited workflow is incomplete.")
  if (def.steps.length > MAX_STEPS) return fail(`A workflow can have up to ${MAX_STEPS} tasks.`)
  const teamIds = new Set(run.snapshot.teams.map(team => team.id))
  const previousGraph = run.snapshot.milestoneGraph ?? createDisplayMilestoneGraph(run.snapshot.steps, run.snapshot.teamMap?.stepTeams ?? {})
  const { taskDisplayOrder: order, ...withoutOrder } = def.graph
  const { taskDisplayOrder: previousOrder, ...previousLayout } = withDefaultDeadlineGroups(previousGraph)
  const lastOrder = previousOrder ?? run.snapshot.taskDisplayOrder
  const reorderOnly = !sameJson(order, lastOrder) && sameJson(def.steps, run.snapshot.steps)
    && sameJson(def.stepTeams, run.snapshot.teamMap?.stepTeams ?? {})
    && (sameJson(withoutOrder, previousLayout) || sameJson(withoutOrder, previousGraph))
  const graphProblem = workflowMilestoneGraphError(def.graph, def.steps, reorderOnly ? undefined : teamIds)
  if (graphProblem) return fail(graphProblem)
  if (reorderOnly) {
    const snapshot = run.snapshot.milestoneGraph
      ? { ...run.snapshot, milestoneGraph: { ...run.snapshot.milestoneGraph, taskDisplayOrder: order } }
      : { ...run.snapshot, taskDisplayOrder: order }
    return { error: null, next: { ...state, events: state.events.map(item => item.id === eventId ? { ...event, workflowRun: { ...run, snapshot } } : item) } }
  }
  if (def.steps.some(step => !teamIds.has(def.stepTeams[step.key]))) return fail("Choose a team for every task.")

  const snapshot = { ...structuredClone(run.snapshot), steps: structuredClone(def.steps), milestoneGraph: structuredClone(def.graph), teamMap: { version: 1 as const, workflowId: run.templateId, ...run.snapshot.teamMap, stepTeams: { ...def.stepTeams } } }
  // A live copy can still reference an owner seat closed since the event was made.
  const previousByKey = new Map(run.snapshot.steps.map(step => [step.key, step]))
  const validOwners = new Set(state.roles.filter(role => role.fn !== "advisor").map(role => role.id))
  const checkedSteps = snapshot.steps.map(step => {
    const owner = step.ownerRoleId
    return owner && !validOwners.has(owner) && previousByKey.get(step.key)?.ownerRoleId === owner
      ? { ...step, ownerRoleId: null }
      : step
  })
  const definitionProblem = workflowTemplateDraftError({ ...snapshot, steps: checkedSteps }, state.roles)
    ?? retainedRuleError(run.snapshot, snapshot)
  if (definitionProblem) return fail(definitionProblem)
  const beforeBranches = resolveBranches(run.snapshot.steps, run.snapshot.branches)
  const afterBranches = resolveBranches(snapshot.steps, snapshot.branches)
  if (snapshot.steps.some(step => {
    const before = previousByKey.get(step.key)
    return before && (step.customCond !== before.customCond || scopeKey(step, afterBranches) !== scopeKey(before, beforeBranches))
  })) return fail("Edit task conditions in the workflow template for future events.")
  if (run.snapshot.steps.some(step => isAsuStep(step) && !sameJson(previousGraph.taskAnchors[step.key], def.graph.taskAnchors[step.key]))) {
    return fail("School deadlines come from the rule engine.")
  }
  const mine = state.nodes.filter(node => node.eventId === eventId)
  const ofRun = (node: Node) => node.workflowSource?.runId === run.id
  const byStep = new Map(mine.filter(ofRun).map(node => [node.workflowSource!.templateStepId, node]))
  // Editing event details can change its current facts. Only an explicit flow add or delete changes the existing task set.
  const stepInclusion = new Map(run.snapshot.steps.map(step => [step.key, byStep.has(step.key)]))
  const edited = { ...event, workflowRun: { ...run, snapshot } }
  const steps = resolveTeamTaskOwners(state, generationSteps(snapshot), def.stepTeams, event.teamLeads)
  const generated = buildEventNodes(edited, state.roles, { steps, branches: snapshot.branches, mode: snapshot.kind, explicitOwnersOnly: true, restoreMissingCore: false, stepInclusion })
  const idOf = new Map(generated.map(node => [node.id, byStep.get(node.stepKey!)?.id ?? `${run.id}:${node.stepKey}`]))
  const keep = new Set(generated.map(node => node.stepKey!))

  const removed = mine.filter(node => ofRun(node) && !keep.has(node.workflowSource!.templateStepId))
  for (const node of removed) {
    const reason = cannotDelete(node)
    if (reason) return fail(`“${node.title}” stays: ${reason}`)
    if (hasWork(node)) return fail(`“${node.title}” has work on it, so it stays.`)
  }

  // Compare the previous and edited definitions. A separate live change (for example, via Ask) stays in the event.
  const gone = new Set(removed.map(node => node.id))
  const previousSteps = stepsFor(event, generationSteps(run.snapshot), run.snapshot.branches, { requireCore: run.snapshot.kind !== "custom", restoreMissingCore: false, stepInclusion })
  const previousLinks = new Map(previousSteps.map(step => [
    step.key, new Set((step.dependsOn ?? []).map(key => byStep.get(key)?.id).filter((id): id is string => !!id)),
  ]))
  const rebuilt = generated.map(fresh => {
    const id = idOf.get(fresh.id)!
    const authored = fresh.dependsOn.map(dep => idOf.get(dep)).filter((dep): dep is string => !!dep)
    const teamId = snapshot.teamMap.stepTeams[fresh.stepKey!]
    const live = byStep.get(fresh.stepKey!)
    if (live) {
      const previous = previousLinks.get(fresh.stepKey!)
      const dependsOn = [...new Set([
        ...live.dependsOn.filter(dep => !gone.has(dep) && (!previous?.has(dep) || authored.includes(dep))),
        ...authored.filter(dep => !previous?.has(dep)),
      ])]
      const structure = Object.fromEntries(STRUCTURE.map(key => [key, key === "dependsOn" ? dependsOn : key === "teamId" ? teamId : (fresh as unknown as Record<string, unknown>)[key]]))
      return { ...live, ...structure } as Node
    }
    return { ...fresh, id, dependsOn: authored, teamId, workflowSource: { runId: run.id, templateId: run.templateId, templateVersion: run.templateVersion, templateStepId: fresh.stepKey! }, assignedOn: state.today, ownerVersion: 0, status: fresh.ownerId && holdsSeat(state, fresh.ownerId) ? "accepted" : "unclaimed", acceptedOn: fresh.ownerId && holdsSeat(state, fresh.ownerId) ? state.today : null } as Node
  })
  if (rebuilt.some(node => state.nodes.some(other => other.id === node.id && other.eventId !== eventId))) return fail("A task with this ID already exists.")
  // Tasks of this event that are not part of the saved workflow (a linked club task, a step added another way) stay as they are.
  const others = mine.filter(node => !ofRun(node)).map(node => node.dependsOn.some(dep => gone.has(dep)) ? { ...node, dependsOn: node.dependsOn.filter(dep => !gone.has(dep)) } : node)
  const eventNodes = [...rebuilt, ...others]
  if (topoOrder(eventNodes).looped.length) return fail("A task cannot wait for itself through other tasks.")

  const drop = <T extends { nodeId: string }>(items: T[]) => items.filter(item => !gone.has(item.nodeId))
  const next: DemoState = {
    ...state,
    events: state.events.map(candidate => (candidate.id === eventId ? edited : candidate)),
    nodes: [...state.nodes.filter(node => node.eventId !== eventId), ...eventNodes],
    nudges: drop(state.nudges), extensionRequests: drop(state.extensionRequests), notifications: drop(state.notifications),
    silenceCases: drop(state.silenceCases), protocolLog: drop(state.protocolLog), officerGrants: drop(state.officerGrants),
  }
  return { error: null, next: applySchedule(next) }
}

lazyActions.editRunFlow = editRunFlow
