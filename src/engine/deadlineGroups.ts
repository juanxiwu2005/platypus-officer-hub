import type { StepTemplate, WorkflowMilestoneGraph } from "../data/types"
import { isAsuStep } from "./workflowPolicy"
import { MAX_DEADLINE_GROUPS, taskCalendarOffset, workflowMilestoneSteps } from "./workflowMilestones"
import { anchorForDeadline, authoredDeadlineBinding, deadlineBinding, deadlineGroupLabel, deadlinePositions, deadlineTaskBinding, EVENT_DAY_GROUP_ID, WORKFLOW_DAY_IDS, type DeadlineGroup, type DeadlinePosition } from "./deadlineCalendar"

export { deadlineBinding, deadlineGroupLabel, deadlinePositions, deadlineTaskBinding, EVENT_DAY_GROUP_ID, MAX_DEADLINE_GROUPS }
export type { DeadlineGroup }
export const DEFAULT_DEADLINE_GROUP_OFFSETS: readonly number[] = [-60, -30, -14, -7, 0, 7]
export const sortedDeadlineGroups = deadlinePositions
export type DeadlineRule = Pick<DeadlineGroup, "offsetDays" | "anchor">

/** The latest group that is not after `offsetDays`, so merging only ever moves a deadline earlier. */
export function snapToDeadlineGroup<T extends { offsetDays: number }>(offsetDays: number, groups: readonly T[]): T {
  const sorted = [...groups].sort((a, b) => a.offsetDays - b.offsetDays)
  return [...sorted].reverse().find(group => group.offsetDays <= offsetDays) ?? sorted[0]
}

/** The group a task belongs to. An ASU task is shown in the group at or before its rule date. */
export function deadlineGroupOf(graph: WorkflowMilestoneGraph, stepKey: string): DeadlinePosition | null {
  const groups = deadlinePositions(graph), offset = taskCalendarOffset(graph, stepKey)
  if (!groups?.length || offset === null) return null
  return snapToDeadlineGroup(offset, groups)
}

export interface TaskCluster { teamId: string; groupId: string; offsetDays: number; stepKeys: string[] }

/** Team × Deadline Group, in group order, then team order as given (unknown teams last). Empty clusters are omitted. */
export function taskClusters(steps: readonly StepTemplate[], graph: WorkflowMilestoneGraph, stepTeams: Readonly<Record<string, string>>, teamOrder: readonly string[] = []): TaskCluster[] {
  const clusters = new Map<string, TaskCluster>()
  for (const stepKey of displayTaskOrder(steps, graph)) {
    const group = deadlineGroupOf(graph, stepKey)
    if (!group) continue
    const teamId = stepTeams[stepKey] ?? "", id = `${group.id}\u0000${teamId}`
    const cluster = clusters.get(id) ?? { teamId, groupId: group.id, offsetDays: group.offsetDays, stepKeys: [] }
    cluster.stepKeys.push(stepKey); clusters.set(id, cluster)
  }
  const rank = (teamId: string) => { const at = teamOrder.indexOf(teamId); return at < 0 ? teamOrder.length : at }
  return [...clusters.values()].sort((a, b) => a.offsetDays - b.offsetDays || rank(a.teamId) - rank(b.teamId) || a.teamId.localeCompare(b.teamId))
}

/** Default groups organize older anchors without modifying their dates or prerequisites. */
export function withDefaultDeadlineGroups(graph: WorkflowMilestoneGraph, preserve = true): WorkflowMilestoneGraph {
  if (graph.deadlineGroups) return graph
  let n = 0
  const deadlineGroups = DEFAULT_DEADLINE_GROUP_OFFSETS.map(offsetDays => ({
    id: offsetDays === 0 ? EVENT_DAY_GROUP_ID : `group-${++n}`, offsetDays,
  }))
  return { ...graph, deadlineGroups, ...(preserve ? { preserveDeadlineAnchors: true as const } : { routeDependencies: false as const, routeLinksCleared: true as const }) }
}

export function displayTaskOrder(steps: readonly StepTemplate[], graph: WorkflowMilestoneGraph): string[] {
  const ranks = new Set(graph.taskDisplayOrder)
  return [...ranks, ...steps.filter(step => !ranks.has(step.key)).map(step => step.key)]
}

export interface DeadlineGroupAdoption {
  steps: StepTemplate[]
  graph: WorkflowMilestoneGraph
  /** Tasks whose deadline moved earlier, with old and new calendar offsets. */
  moved: { key: string; from: number; to: number }[]
  /** Prerequisites the old team routes or main line implied that are no longer applied (DECISIONS.md §1.4). */
  droppedRouteLinks: number
}

/**
 * One-time move of an older draft to deadline groups. Team routes and the main line become display only and their
 * implied prerequisites stop applying: only the explicit Waits for stay (DECISIONS.md §1.4, 2026-12-05; until then
 * adoption copied route links into Waits for, which src/data/routeDependencyCleanup.ts removes from older saves).
 * The graph is marked `routeLinksCleared` so that cleanup never touches it. Every task that is not ASU-required joins
 * the latest group at or before its old deadline; ASU tasks keep their anchor untouched. A task earlier than every
 * default group gets its own group.
 */
export function adoptDeadlineGroups(steps: readonly StepTemplate[], graph: WorkflowMilestoneGraph, offsets: readonly number[] = DEFAULT_DEADLINE_GROUP_OFFSETS): DeadlineGroupAdoption {
  if (graph.deadlineGroups) return { steps: [...steps], graph, moved: [], droppedRouteLinks: 0 }
  const earliest = Math.min(...steps.filter(step => !isAsuStep(step)).map(step => taskCalendarOffset(graph, step.key) ?? 0), 0)
  const wanted = [...new Set([...(earliest < Math.min(...offsets) ? [earliest] : []), ...offsets, 0])].sort((a, b) => a - b).slice(0, MAX_DEADLINE_GROUPS)
  let n = 0
  const groups: DeadlineGroup[] = wanted.map(offsetDays => ({ id: offsetDays === 0 ? EVENT_DAY_GROUP_ID : `group-${++n}`, offsetDays }))
  const effective = workflowMilestoneSteps(steps, graph)
  const droppedRouteLinks = steps.reduce((count, step, index) => {
    const explicit = new Set(step.dependsOn ?? [])
    return count + (effective[index].dependsOn ?? []).filter(id => !explicit.has(id)).length
  }, 0)
  const positions = deadlinePositions({ ...graph, deadlineGroups: groups })
  const taskAnchors = { ...graph.taskAnchors }, moved: DeadlineGroupAdoption["moved"] = []
  for (const step of steps) {
    if (isAsuStep(step)) continue
    const from = taskCalendarOffset(graph, step.key)
    if (from === null) continue
    const to = snapToDeadlineGroup(from, positions)
    if (to.offsetDays !== from) moved.push({ key: step.key, from, to: to.offsetDays })
    taskAnchors[step.key] = anchorForDeadline(to.bindings[0])
  }
  return { steps: [...steps], graph: { ...graph, taskAnchors, deadlineGroups: groups, routeDependencies: false, routeLinksCleared: true }, moved, droppedRouteLinks }
}

/** Puts every non-ASU task that is off a group onto the latest group at or before it (used after structural edits). */
export function snapAnchorsToGroups(steps: readonly StepTemplate[], graph: WorkflowMilestoneGraph): WorkflowMilestoneGraph {
  const groups = deadlinePositions(graph)
  if (!groups.length || graph.preserveDeadlineAnchors) return graph
  const offsets = new Set(groups.map(group => group.offsetDays))
  let taskAnchors: WorkflowMilestoneGraph["taskAnchors"] | null = null
  for (const step of steps) {
    if (isAsuStep(step)) continue
    const anchor = graph.taskAnchors[step.key], offset = taskCalendarOffset(graph, step.key)
    if (!anchor || offset === null || ((anchor.unit ?? "calendar") === "calendar" && offsets.has(offset) && (!anchor.deadlineGroupId || deadlineBinding(graph, anchor.deadlineGroupId)?.offsetDays === offset))) continue
    taskAnchors ??= { ...graph.taskAnchors }
    taskAnchors[step.key] = anchorForDeadline(snapToDeadlineGroup(offset, groups).bindings[0])
  }
  return taskAnchors ? { ...graph, taskAnchors } : graph
}

export interface DeadlineGroupResult { graph: WorkflowMilestoneGraph; error: string | null; warning: string | null }
const refuse = (graph: WorkflowMilestoneGraph, error: string): DeadlineGroupResult => ({ graph, error, warning: null })
const validOffset = (value: number) => Number.isInteger(value) && Math.abs(value) <= 365
const days = (count: number) => `${count} day${count === 1 ? "" : "s"}`

/** Waits-for links whose prerequisite is due after the task itself (exact offsets, not groups). */
export function deadlineConflicts(steps: readonly StepTemplate[], graph: WorkflowMilestoneGraph): { key: string; waitsFor: string; taskOffset: number; prerequisiteOffset: number }[] {
  const keys = new Set(steps.map(step => step.key))
  return workflowMilestoneSteps(steps, graph).flatMap(step => {
    const taskOffset = taskCalendarOffset(graph, step.key)
    if (taskOffset === null) return []
    return (step.dependsOn ?? []).filter(id => keys.has(id)).flatMap(id => {
      const prerequisiteOffset = taskCalendarOffset(graph, id)
      return prerequisiteOffset !== null && prerequisiteOffset > taskOffset ? [{ key: step.key, waitsFor: id, taskOffset, prerequisiteOffset }] : []
    })
  })
}

const ruleOf = (value: number | DeadlineRule): DeadlineRule => typeof value === "number" ? { offsetDays: value } : value
const ruleValid = ({ offsetDays, anchor }: DeadlineRule) => validOffset(offsetDays) && offsetDays !== 0 && (anchor === undefined || (anchor === "event-end" && offsetDays > 0))
const sameRule = (a: DeadlineRule, b: DeadlineRule) => a.offsetDays === b.offsetDays && a.anchor === b.anchor

export function moveDeadlineGroup(steps: readonly StepTemplate[], graph: WorkflowMilestoneGraph, groupId: string, value: number | DeadlineRule): DeadlineGroupResult {
  const from = deadlineBinding(graph, groupId), rule = ruleOf(value)
  if (!from) return refuse(graph, "Choose an existing deadline group.")
  if (from.fixed) return refuse(graph, "Event days stay fixed.")
  if (!ruleValid(rule)) return refuse(graph, "Choose a whole number from 1 to 365 days before or after the event.")
  if (sameRule(from.group!, rule)) return { graph, error: null, warning: null }
  if (graph.deadlineGroups!.some(item => item.id !== groupId && sameRule(item, rule))) return refuse(graph, "A deadline group already uses that date rule.")
  const group = { id: groupId, ...rule }, to = authoredDeadlineBinding(graph, group)
  let count = 0
  const taskAnchors = { ...graph.taskAnchors }
  for (const step of steps) {
    if (isAsuStep(step) || deadlineTaskBinding(graph, step.key)?.id !== groupId) continue
    taskAnchors[step.key] = anchorForDeadline(to)
    count++
  }
  const next = { ...graph, taskAnchors, deadlineGroups: graph.deadlineGroups!.map(item => item.id === groupId ? group : item) }
  const delta = to.offsetDays - from.offsetDays
  return { graph: next, error: null, warning: delta && count ? `${count} task${count === 1 ? "" : "s"} move ${days(Math.abs(delta))} ${delta > 0 ? "later" : "earlier"}.` : null }
}

export function addDeadlineGroup(graph: WorkflowMilestoneGraph, value: number | DeadlineRule, id = `group-${crypto.randomUUID()}`): DeadlineGroupResult {
  const groups = graph.deadlineGroups, rule = ruleOf(value)
  if (!groups) return refuse(graph, "This workflow does not use deadline groups yet.")
  if (groups.filter(group => group.offsetDays !== 0).length >= MAX_DEADLINE_GROUPS) return refuse(graph, `A workflow can have up to ${MAX_DEADLINE_GROUPS} deadline groups besides the event days.`)
  if (!ruleValid(rule)) return refuse(graph, "Choose a whole number from 1 to 365 days before or after the event.")
  if (groups.some(group => sameRule(group, rule))) return refuse(graph, "A deadline group already uses that date rule.")
  if ((WORKFLOW_DAY_IDS as readonly string[]).includes(id) || id === EVENT_DAY_GROUP_ID || groups.some(group => group.id === id)) return refuse(graph, "Choose a new group identifier.")
  return { graph: { ...graph, deadlineGroups: [...groups, { id, ...rule }] }, error: null, warning: null }
}

/** Move all tasks bound to the removed group atomically. School-rule dates are never rewritten. */
export function removeDeadlineGroup(steps: readonly StepTemplate[], graph: WorkflowMilestoneGraph, groupId: string, destinationId?: string): DeadlineGroupResult {
  const group = deadlineBinding(graph, groupId)
  if (!group) return refuse(graph, "Choose an existing deadline group.")
  if (group.fixed) return refuse(graph, "Event days stay fixed.")
  const affected = steps.filter(step => !isAsuStep(step) && deadlineTaskBinding(graph, step.key)?.id === groupId)
  const destination = destinationId ? deadlineBinding(graph, destinationId) : undefined
  if (affected.length && (!destination || destination.id === groupId)) return refuse(graph, "Choose where this group's tasks should go.")
  const taskAnchors = { ...graph.taskAnchors }
  for (const step of affected) taskAnchors[step.key] = anchorForDeadline(destination!)
  const next = { ...graph, taskAnchors, deadlineGroups: graph.deadlineGroups!.filter(item => item.id !== groupId) }
  return { graph: next, error: null, warning: affected.length ? `Moved ${affected.length} task${affected.length === 1 ? "" : "s"} to ${destination!.label}.` : null }
}

export function setTaskDeadlineGroup(steps: readonly StepTemplate[], graph: WorkflowMilestoneGraph, stepKey: string, groupId: string): DeadlineGroupResult {
  const step = steps.find(item => item.key === stepKey), group = deadlineBinding(graph, groupId)
  if (!step || !group) return refuse(graph, "Choose a task and a deadline group.")
  if (isAsuStep(step)) return refuse(graph, "School deadlines come from the rule engine.")
  if (deadlineTaskBinding(graph, stepKey)?.id === group.id) return { graph, error: null, warning: null }
  const from = taskCalendarOffset(graph, stepKey)
  const next = { ...graph, taskAnchors: { ...graph.taskAnchors, [stepKey]: anchorForDeadline(group) } }
  return { graph: next, error: null, warning: from !== null && group.offsetDays > from ? `${step.title} is now due at ${group.label}: ${days(group.offsetDays - from)} less.` : null }
}
