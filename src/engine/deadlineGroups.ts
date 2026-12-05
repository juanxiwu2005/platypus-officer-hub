import type { StepTemplate, WorkflowMilestoneGraph } from "../data/types"
import { isAsuStep } from "./workflowPolicy"
import { MAX_DEADLINE_GROUPS, taskCalendarOffset, workflowMilestoneSteps, WORKFLOW_DAY_ONE } from "./workflowMilestones"

/**
 * Adaptive milestone workflow, phase 1 (Juanxi 2026-12-03): Deadline Groups and Task Clusters.
 * A group is a named deadline in calendar days from Day 1; a cluster is Team × Deadline Group and is never stored.
 * These functions only move offsets. Dates stay with the rule engine (workflowMilestoneTaskDate).
 */
export type DeadlineGroup = NonNullable<WorkflowMilestoneGraph["deadlineGroups"]>[number]
export { MAX_DEADLINE_GROUPS }
export const DEFAULT_DEADLINE_GROUP_OFFSETS: readonly number[] = [-60, -30, -14, -7, 0, 7]
export const EVENT_DAY_GROUP_ID = "group-event-day"

export const deadlineGroupLabel = (offsetDays: number): string => offsetDays === 0 ? "T0" : offsetDays < 0 ? `T−${-offsetDays}` : `T+${offsetDays}`

export function sortedDeadlineGroups(graph: WorkflowMilestoneGraph): DeadlineGroup[] {
  return [...graph.deadlineGroups ?? []].sort((a, b) => a.offsetDays - b.offsetDays)
}

/** The latest group that is not after `offsetDays`, so merging only ever moves a deadline earlier. */
export function snapToDeadlineGroup(offsetDays: number, groups: readonly DeadlineGroup[]): DeadlineGroup {
  const sorted = [...groups].sort((a, b) => a.offsetDays - b.offsetDays)
  return [...sorted].reverse().find(group => group.offsetDays <= offsetDays) ?? sorted[0]
}

/** The group a task belongs to. An ASU task is shown in the group at or before its rule date. */
export function deadlineGroupOf(graph: WorkflowMilestoneGraph, stepKey: string): DeadlineGroup | null {
  const groups = graph.deadlineGroups, offset = taskCalendarOffset(graph, stepKey)
  if (!groups?.length || offset === null) return null
  return snapToDeadlineGroup(offset, groups)
}

export interface TaskCluster { teamId: string; groupId: string; offsetDays: number; stepKeys: string[] }

/** Team × Deadline Group, in group order, then team order as given (unknown teams last). Empty clusters are omitted. */
export function taskClusters(steps: readonly StepTemplate[], graph: WorkflowMilestoneGraph, stepTeams: Readonly<Record<string, string>>, teamOrder: readonly string[] = []): TaskCluster[] {
  const clusters = new Map<string, TaskCluster>()
  for (const step of steps) {
    const group = deadlineGroupOf(graph, step.key)
    if (!group) continue
    const teamId = stepTeams[step.key] ?? "", id = `${group.id}\u0000${teamId}`
    const cluster = clusters.get(id) ?? { teamId, groupId: group.id, offsetDays: group.offsetDays, stepKeys: [] }
    cluster.stepKeys.push(step.key); clusters.set(id, cluster)
  }
  const rank = (teamId: string) => { const at = teamOrder.indexOf(teamId); return at < 0 ? teamOrder.length : at }
  return [...clusters.values()].sort((a, b) => a.offsetDays - b.offsetDays || rank(a.teamId) - rank(b.teamId) || a.teamId.localeCompare(b.teamId))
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
  const taskAnchors = { ...graph.taskAnchors }, moved: DeadlineGroupAdoption["moved"] = []
  for (const step of steps) {
    if (isAsuStep(step)) continue
    const from = taskCalendarOffset(graph, step.key)
    if (from === null) continue
    const to = snapToDeadlineGroup(from, groups).offsetDays
    if (to !== from) moved.push({ key: step.key, from, to })
    taskAnchors[step.key] = { eventDayId: WORKFLOW_DAY_ONE, offsetDays: to, unit: "calendar" }
  }
  return { steps: [...steps], graph: { ...graph, taskAnchors, deadlineGroups: groups, routeDependencies: false, routeLinksCleared: true }, moved, droppedRouteLinks }
}

/** Puts every non-ASU task that is off a group onto the latest group at or before it (used after structural edits). */
export function snapAnchorsToGroups(steps: readonly StepTemplate[], graph: WorkflowMilestoneGraph): WorkflowMilestoneGraph {
  const groups = graph.deadlineGroups
  if (!groups?.length) return graph
  const offsets = new Set(groups.map(group => group.offsetDays))
  let taskAnchors: WorkflowMilestoneGraph["taskAnchors"] | null = null
  for (const step of steps) {
    if (isAsuStep(step)) continue
    const anchor = graph.taskAnchors[step.key], offset = taskCalendarOffset(graph, step.key)
    if (!anchor || offset === null || ((anchor.unit ?? "calendar") === "calendar" && offsets.has(offset))) continue
    taskAnchors ??= { ...graph.taskAnchors }
    taskAnchors[step.key] = { eventDayId: WORKFLOW_DAY_ONE, offsetDays: snapToDeadlineGroup(offset, groups).offsetDays, unit: "calendar" }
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

/**
 * Move a whole group. Earlier means more time and needs no warning; later warns. ASU tasks keep their rule dates.
 * The event day group never moves, and two groups never share a day.
 */
export function moveDeadlineGroup(steps: readonly StepTemplate[], graph: WorkflowMilestoneGraph, groupId: string, offsetDays: number): DeadlineGroupResult {
  const group = graph.deadlineGroups?.find(item => item.id === groupId)
  if (!group) return refuse(graph, "Choose an existing deadline group.")
  if (group.offsetDays === 0) return refuse(graph, "The event day stays fixed.")
  if (!validOffset(offsetDays) || offsetDays === 0) return refuse(graph, "Choose a whole number of days within 365 days of the event, other than the event day.")
  if (offsetDays === group.offsetDays) return { graph, error: null, warning: null }
  if (graph.deadlineGroups!.some(item => item.id !== groupId && item.offsetDays === offsetDays)) return refuse(graph, `${deadlineGroupLabel(offsetDays)} already exists. Move its tasks instead.`)
  const taskAnchors = { ...graph.taskAnchors }
  let count = 0
  for (const step of steps) {
    if (isAsuStep(step) || taskCalendarOffset(graph, step.key) !== group.offsetDays) continue
    taskAnchors[step.key] = { eventDayId: WORKFLOW_DAY_ONE, offsetDays, unit: "calendar" }
    count++
  }
  const next = { ...graph, taskAnchors, deadlineGroups: graph.deadlineGroups!.map(item => item.id === groupId ? { ...item, offsetDays } : item) }
  const later = offsetDays > group.offsetDays
  return { graph: next, error: null, warning: later && count ? `${deadlineGroupLabel(group.offsetDays)} moved to ${deadlineGroupLabel(offsetDays)}: ${count} task${count === 1 ? "" : "s"} now have ${days(offsetDays - group.offsetDays)} less.` : null }
}

export function addDeadlineGroup(graph: WorkflowMilestoneGraph, offsetDays: number, id = `group-${crypto.randomUUID()}`): DeadlineGroupResult {
  const groups = graph.deadlineGroups
  if (!groups) return refuse(graph, "This workflow does not use deadline groups yet.")
  if (groups.length >= MAX_DEADLINE_GROUPS) return refuse(graph, `A workflow can have up to ${MAX_DEADLINE_GROUPS} deadline groups. Remove an empty one first.`)
  if (!validOffset(offsetDays)) return refuse(graph, "Choose a whole number of days within 365 days of the event.")
  if (groups.some(group => group.offsetDays === offsetDays)) return refuse(graph, `${deadlineGroupLabel(offsetDays)} already exists.`)
  if (groups.some(group => group.id === id)) return refuse(graph, "Choose a new group identifier.")
  return { graph: { ...graph, deadlineGroups: [...groups, { id, offsetDays }] }, error: null, warning: null }
}

/** Only an empty group, other than the event day, can be removed; no task changes as a side effect. */
export function removeDeadlineGroup(steps: readonly StepTemplate[], graph: WorkflowMilestoneGraph, groupId: string): DeadlineGroupResult {
  const group = graph.deadlineGroups?.find(item => item.id === groupId)
  if (!group) return refuse(graph, "Choose an existing deadline group.")
  if (group.offsetDays === 0) return refuse(graph, "The event day stays.")
  if (steps.some(step => deadlineGroupOf(graph, step.key)?.id === groupId)) return refuse(graph, "Move this group's tasks first.")
  return { graph: { ...graph, deadlineGroups: graph.deadlineGroups!.filter(item => item.id !== groupId) }, error: null, warning: null }
}

/** Put one task on a group. ASU tasks are refused; a later group warns that the task has less time. */
export function setTaskDeadlineGroup(steps: readonly StepTemplate[], graph: WorkflowMilestoneGraph, stepKey: string, groupId: string): DeadlineGroupResult {
  const step = steps.find(item => item.key === stepKey), group = graph.deadlineGroups?.find(item => item.id === groupId)
  if (!step || !group) return refuse(graph, "Choose a task and a deadline group.")
  if (isAsuStep(step)) return refuse(graph, "School deadlines come from the rule engine.")
  const from = taskCalendarOffset(graph, stepKey)
  if (from === group.offsetDays) return { graph, error: null, warning: null }
  const next = { ...graph, taskAnchors: { ...graph.taskAnchors, [stepKey]: { eventDayId: WORKFLOW_DAY_ONE, offsetDays: group.offsetDays, unit: "calendar" as const } } }
  return { graph: next, error: null, warning: from !== null && group.offsetDays > from ? `${step.title} is now due at ${deadlineGroupLabel(group.offsetDays)}: ${days(group.offsetDays - from)} less.` : null }
}
