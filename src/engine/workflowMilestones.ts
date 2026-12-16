import type { EventDayCount, StepTemplate, WorkflowMilestoneGraph } from "../data/types"
import { addDays } from "../lib/dates"
import { shiftWork } from "./calendar"
import { orderedWorkflowSteps } from "./workflowSequence"
import { isAsuStep } from "./workflowPolicy"
import { placementOf } from "./workflowBranches"
import { anchorForDeadline, deadlinePositions, deadlineTaskBinding, WORKFLOW_DAY_IDS } from "./deadlineCalendar"

export const WORKFLOW_START = "__start__"
export const WORKFLOW_DONE = "__end__"
export const [WORKFLOW_DAY_ONE, WORKFLOW_DAY_TWO, WORKFLOW_DAY_THREE] = WORKFLOW_DAY_IDS
export const EVENT_DAY_COUNTS = [1, 2, 3] as const
export const isEventDayCount = (value: unknown): value is EventDayCount => value === 1 || value === 2 || value === 3
/** The validator's message when Start, the event days or Done are out of order on the main line. */
export const WORKFLOW_MAIN_LINE_ORDER_ERROR = "Keep Start, each event day and Done in order on the main line."
const reserved = new Set<string>([WORKFLOW_START, WORKFLOW_DONE, ...WORKFLOW_DAY_IDS])

/** Creates version metadata only. Original tasks, business conditions and dependency objects stay untouched. */
export function createWorkflowMilestoneGraph(steps: readonly StepTemplate[], stepTeams: Readonly<Record<string, string>>, dayCount: EventDayCount = 1): WorkflowMilestoneGraph {
  const ordered = orderedWorkflowSteps(steps)
  const byKey = new Set(steps.map(step => step.key))
  const before = ["finalcheck", "checkin"].filter(key => byKey.has(key))
  const after = ["headcount"].filter(key => byKey.has(key))
  const days = WORKFLOW_DAY_IDS.slice(0, dayCount)
  const spine = [WORKFLOW_START, ...before, ...days, ...after, WORKFLOW_DONE]
  const shared = new Set(spine), groups = new Map<string, { teamId: string; close: boolean; stepIds: string[] }>()
  for (const step of ordered) {
    if (shared.has(step.key)) continue
    const teamId = stepTeams[step.key] ?? ""
    const close = step.phase === "close", id = JSON.stringify([teamId, close, placementOf(step).branchId])
    const group = groups.get(id) ?? { teamId, close, stepIds: [] }
    group.stepIds.push(step.key); groups.set(id, group)
  }
  return {
    version: 1, start: { title: "Start", details: "" }, done: { title: "Done", details: "" }, spine,
    eventDays: days.map((id, index) => ({ id, title: dayCount === 1 ? "Event day" : `Day ${index + 1}`, offsetDays: index, details: "" })),
    teamBranches: [...groups.values()].map((group, index) => ({ id: `team-route-${index + 1}`, teamId: group.teamId, fromId: group.close ? after.at(-1) ?? days.at(-1)! : WORKFLOW_START, toId: group.close ? WORKFLOW_DONE : before[0] ?? days[0], stepIds: group.stepIds })),
    taskAnchors: Object.fromEntries(steps.map(step => {
      const timing = step.timing, anchor = step.anchor?.kind === "rule" || step.anchor?.kind === "target" ? step.anchor : undefined
      return [step.key, { eventDayId: step.phase === "close" && !isAsuStep(step) ? days.at(-1)! : days[0], offsetDays: 0 - (timing?.dueDays ?? anchor?.days ?? (step.phase === "close" ? -1 : 7)), unit: timing?.unit ?? anchor?.unit ?? "calendar" }]
    })),
  }
}

/** An event without an authored graph gets stations for display while its tasks retain their existing prerequisites. */
export function createDisplayMilestoneGraph(steps: readonly StepTemplate[], stepTeams: Readonly<Record<string, string>>): WorkflowMilestoneGraph {
  return { ...createWorkflowMilestoneGraph(steps, stepTeams), routeDependencies: false }
}

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value)
const text = (value: unknown, max: number, empty = false): value is string => typeof value === "string" && (empty || !!value.trim()) && value.length <= max
const endpoint = (value: unknown): boolean => object(value) && text(value.title, 120) && text(value.details, 2000, true)

/** One strict validator for drafts, publication, execution and editor errors. Unknown structures never execute. */
export function workflowMilestoneGraphError(value: unknown, steps: readonly StepTemplate[], teamIds?: ReadonlySet<string>): string | null {
  if (!object(value) || value.version !== 1 || !endpoint(value.start) || !endpoint(value.done) || !Array.isArray(value.eventDays) || !isEventDayCount(value.eventDays.length)) return "Use a workflow with one to three event days."
  const graph = value as unknown as WorkflowMilestoneGraph
  for (const [index, day] of graph.eventDays.entries()) {
    if (!object(day) || !text(day.title, 120) || !text(day.details, 2000, true) || day.id !== WORKFLOW_DAY_IDS[index] || !Number.isInteger(day.offsetDays) || (index === 0 ? day.offsetDays !== 0 : day.offsetDays <= graph.eventDays[index - 1].offsetDays || day.offsetDays > 365)) return "Day 1 stays on the event date. Set each later day after the preceding day."
  }
  const keys = new Set(steps.map(step => step.key)), days = new Set(graph.eventDays.map(day => day.id))
  if (keys.size !== steps.length || steps.some(step => reserved.has(step.key))) return "Give real tasks stable IDs separate from workflow stations."
  if (!Array.isArray(graph.spine) || graph.spine.length < graph.eventDays.length + 2 || graph.spine.length > steps.length + graph.eventDays.length + 2 || graph.spine[0] !== WORKFLOW_START || graph.spine.at(-1) !== WORKFLOW_DONE || new Set(graph.spine).size !== graph.spine.length || graph.spine.some(id => typeof id !== "string" || (!keys.has(id) && !days.has(id) && id !== WORKFLOW_START && id !== WORKFLOW_DONE)) || graph.eventDays.some(day => !graph.spine.includes(day.id)) || graph.eventDays.some((day, index) => index > 0 && graph.spine.indexOf(day.id) < graph.spine.indexOf(graph.eventDays[index - 1].id))) return WORKFLOW_MAIN_LINE_ORDER_ERROR
  if (!Array.isArray(graph.teamBranches) || graph.teamBranches.length > 60 || !object(graph.taskAnchors)) return "Use valid team branches and task dates."
  const occupied = new Set(graph.spine.filter(id => keys.has(id))), branchIds = new Set<string>()
  for (const branch of graph.teamBranches) {
    if (!object(branch) || !text(branch.id, 100) || branchIds.has(branch.id) || !text(branch.teamId, 100, true) || (teamIds && (!branch.teamId.trim() || !teamIds.has(branch.teamId))) || !Array.isArray(branch.stepIds) || !graph.spine.includes(branch.fromId) || !graph.spine.includes(branch.toId) || graph.spine.indexOf(branch.fromId) >= graph.spine.indexOf(branch.toId)) return "Choose an existing team and main-line departure and arrival for every branch."
    if (branch.details !== undefined && !text(branch.details, 400, true)) return "Keep each team branch description to 400 characters."
    if ((branch.side !== undefined && branch.side !== "above" && branch.side !== "below") || (branch.order !== undefined && (!Number.isInteger(branch.order) || branch.order < 0 || branch.order > 1000))) return "Place each team lane above or below the main line."
    branchIds.add(branch.id)
    for (const key of branch.stepIds) {
      if (!keys.has(key) || occupied.has(key)) return "Place each real task exactly once on the main line or a team branch."
      occupied.add(key)
    }
  }
  if (occupied.size !== keys.size) return "Place each real task exactly once on the main line or a team branch."
  if (Object.keys(graph.taskAnchors).length !== keys.size || Object.keys(graph.taskAnchors).some(key => !keys.has(key))) return "Choose an event day for every task date."
  for (const step of steps) {
    const anchor = graph.taskAnchors[step.key]
    if (!object(anchor) || !days.has(anchor.eventDayId) || !Number.isInteger(anchor.offsetDays) || Math.abs(anchor.offsetDays) > 365 || (anchor.unit !== undefined && anchor.unit !== "calendar" && anchor.unit !== "business")) return "Set each task within 365 whole days of an existing event day."
    if (isAsuStep(step) && anchor.eventDayId !== WORKFLOW_DAY_ONE) return "School-required dates stay anchored to Day 1."
  }
  if (graph.routeDependencies !== undefined && graph.routeDependencies !== false) return "Use a supported dependency mode."
  if (graph.routeLinksCleared !== undefined && (graph.routeLinksCleared !== true || graph.routeDependencies !== false)) return "Use a supported dependency mode."
  if (graph.preserveDeadlineAnchors !== undefined && (graph.preserveDeadlineAnchors !== true || !graph.deadlineGroups)) return "Choose a supported deadline group mode."
  if (graph.taskDisplayOrder !== undefined && (!Array.isArray(graph.taskDisplayOrder) || graph.taskDisplayOrder.length > keys.size || new Set(graph.taskDisplayOrder).size !== graph.taskDisplayOrder.length || graph.taskDisplayOrder.some(key => !keys.has(key)))) return "Use distinct existing tasks for display order."
  if (graph.deadlineGroups !== undefined) {
    const problem = deadlineGroupsError(graph, steps)
    if (problem) return problem
  }
  const projected = new Map(workflowMilestoneSteps(steps, graph).map(step => [step.key, step]))
  const visited = new Set<string>(), active = new Set<string>()
  const acyclic = (id: string): boolean => {
    if (active.has(id)) return false
    if (visited.has(id)) return true
    active.add(id)
    if ((projected.get(id)?.dependsOn ?? []).some(parent => !projected.has(parent) || !acyclic(parent))) return false
    active.delete(id); visited.add(id)
    return true
  }
  if (steps.some(step => !acyclic(step.key))) return "The main line, branch joins and existing prerequisites must not form a loop."
  return null
}

/** The most deadline groups one workflow may have (Juanxi 2026-12-03). */
export const MAX_DEADLINE_GROUPS = 8

/** A task's deadline in calendar days from Day 1. Working days are widened to 7 calendar days per 5 so the result is never later. */
export function taskCalendarOffset(graph: WorkflowMilestoneGraph, stepKey: string): number | null {
  const anchor = graph.taskAnchors[stepKey], day = graph.eventDays.find(item => item.id === anchor?.eventDayId)
  if (!anchor || !day) return null
  // Math.floor rounds toward the earlier day on both sides of the event.
  return day.offsetDays + (anchor.unit === "business" ? Math.floor(anchor.offsetDays * 7 / 5) : anchor.offsetDays)
}

function deadlineGroupsError(graph: WorkflowMilestoneGraph, steps: readonly StepTemplate[]): string | null {
  const groups = graph.deadlineGroups
  if (!Array.isArray(groups)) return "Use valid deadline groups."
  const ids = new Set<string>(), offsets = new Set<string>()
  let authored = 0
  for (const group of groups) {
    if (!object(group) || !text(group.id, 100) || ids.has(group.id) || reserved.has(group.id) || !Number.isInteger(group.offsetDays) || Math.abs(group.offsetDays) > 365 || (group.anchor !== undefined && (group.anchor !== "event-end" || group.offsetDays <= 0))) return "Use valid deadline groups."
    const key = `${group.anchor ?? "start"}:${group.offsetDays}`
    if (offsets.has(key)) return "Give each deadline group its own number of days from its anchor."
    ids.add(group.id); offsets.add(key)
    if (group.anchor || group.offsetDays !== 0) authored++
  }
  if (authored > MAX_DEADLINE_GROUPS) return `Use up to ${MAX_DEADLINE_GROUPS} deadline groups besides the event days.`
  const positions = deadlinePositions(graph)
  const byId = new Map(positions.flatMap(position => position.bindings.map(binding => [binding.id, binding] as const)))
  const calendarDates = new Set(positions.map(position => position.offsetDays))
  for (const step of steps) {
    const anchor = graph.taskAnchors[step.key]
    if (isAsuStep(step)) {
      if (anchor.deadlineGroupId !== undefined) return "School deadlines come from the rule engine."
      continue
    }
    if (anchor.deadlineGroupId !== undefined) {
      const binding = byId.get(anchor.deadlineGroupId)
      if (!binding || anchor.unit === "business" || binding.eventDayId !== anchor.eventDayId || binding.relativeOffset !== anchor.offsetDays) return "Keep tasks on their chosen deadline group."
    }
    if (!graph.preserveDeadlineAnchors && (anchor.unit === "business" || !calendarDates.has(taskCalendarOffset(graph, step.key) ?? NaN))) return "Put each task on one of the deadline groups."
  }
  return null
}

/** Event days are pinned calendar dates; no task status or unfinished prerequisite can move them. */
export function workflowMilestoneDates(graph: WorkflowMilestoneGraph, eventDate: string): Record<string, string> {
  return Object.fromEntries(graph.eventDays.map(day => [day.id, addDays(eventDate, day.offsetDays)]))
}

export function workflowMilestoneTaskDate(graph: WorkflowMilestoneGraph, stepKey: string, eventDate: string): string | null {
  const anchor = graph.taskAnchors[stepKey], day = graph.eventDays.find(item => item.id === anchor?.eventDayId)
  if (!anchor || !day) return null
  const date = addDays(eventDate, day.offsetDays)
  return anchor.unit === "business" ? shiftWork(date, anchor.offsetDays) : addDays(date, anchor.offsetDays)
}

/** Add the explicitly authored paths to real task prerequisites, passing transparently through non-task stations. */
export function workflowMilestoneSteps(steps: readonly StepTemplate[], graph: WorkflowMilestoneGraph): StepTemplate[] {
  // Team Route ≠ Task Dependency: once routes are display only, the explicit Waits for list is the whole story.
  if (graph.routeDependencies === false) return steps.map(step => ({ ...step, dependsOn: [...new Set(step.dependsOn ?? [])] }))
  const keys = new Set(steps.map(step => step.key)), incoming = new Map<string, Set<string>>()
  const path = (ids: string[]) => {
    for (let index = 1; index < ids.length; index++) {
      const sources = incoming.get(ids[index]) ?? new Set<string>()
      sources.add(ids[index - 1]); incoming.set(ids[index], sources)
    }
  }
  path(graph.spine)
  for (const branch of graph.teamBranches) path([branch.fromId, ...branch.stepIds, branch.toId])
  const realParents = (id: string, seen = new Set<string>()): string[] => {
    if (keys.has(id)) return [id]
    if (seen.has(id)) return []
    const next = new Set(seen); next.add(id)
    return [...incoming.get(id) ?? []].flatMap(parent => realParents(parent, next))
  }
  return steps.map(step => ({ ...step, dependsOn: [...new Set([...(step.dependsOn ?? []), ...[...incoming.get(step.key) ?? []].flatMap(parent => realParents(parent))])] }))
}

/** The graph for the requested length. Authored follow-up groups follow the last day; legacy groups keep their dates. */
export function withEventDayCount(steps: readonly StepTemplate[], old: WorkflowMilestoneGraph, count: EventDayCount): WorkflowMilestoneGraph {
  if (!isEventDayCount(count) || !isEventDayCount(old.eventDays.length) || old.eventDays.length === count) return old
  const graph = structuredClone(old)
  const oldLast = old.eventDays.at(-1)!
  const oldLastIndex = old.spine.indexOf(oldLast.id)
  if (oldLastIndex < 0) return old
  if (count > old.eventDays.length) {
    const ids = WORKFLOW_DAY_IDS.slice(old.eventDays.length, count)
    if (oldLast.offsetDays + ids.length > 365 || ids.some(id => graph.spine.includes(id))) return old
    graph.eventDays.push(...ids.map((id, index) => ({ id, title: `Day ${old.eventDays.length + index + 1}`, offsetDays: oldLast.offsetDays + index + 1, details: "" })))
    graph.spine.splice(oldLastIndex + 1, 0, ...ids)
    const last = graph.eventDays.at(-1)!
    const postKeys = new Set(old.teamBranches.filter(branch => old.spine.indexOf(branch.fromId) >= oldLastIndex).flatMap(branch => branch.stepIds))
    graph.teamBranches = graph.teamBranches.map(branch => branch.fromId === oldLast.id ? { ...branch, fromId: last.id } : branch)
    if (!old.deadlineGroups) for (const step of steps) if (!isAsuStep(step) && (step.phase === "close" || postKeys.has(step.key))) {
      const anchor = graph.taskAnchors[step.key]
      if (anchor?.eventDayId === oldLast.id) graph.taskAnchors[step.key] = { ...anchor, eventDayId: last.id }
    }
  } else {
    graph.eventDays = graph.eventDays.slice(0, count)
    const removed = new Set(old.eventDays.slice(count).map(day => day.id))
    const last = graph.eventDays.at(-1)!
    graph.spine = graph.spine.filter(id => !removed.has(id))
    graph.teamBranches = graph.teamBranches.map(branch => {
      const fromId = removed.has(branch.fromId) ? last.id : branch.fromId
      let toId = removed.has(branch.toId) ? last.id : branch.toId
      if (graph.spine.indexOf(fromId) >= graph.spine.indexOf(toId)) toId = WORKFLOW_DONE
      return { ...branch, fromId, toId }
    })
    for (const [key, anchor] of Object.entries(graph.taskAnchors)) if (removed.has(anchor.eventDayId)) {
      const previous = deadlineTaskBinding(old, key)
      if (graph.deadlineGroups && previous && !previous.fixed && !previous.group?.anchor) graph.taskAnchors[key] = anchorForDeadline(previous)
      else graph.taskAnchors[key] = { ...anchor, eventDayId: last.id }
    }
  }
  if (graph.deadlineGroups) {
    const newBindings = new Map(deadlinePositions(graph).flatMap(position => position.bindings.map(binding => [binding.id, binding] as const)))
    for (const step of steps) {
      if (isAsuStep(step)) continue
      const previous = deadlineTaskBinding(old, step.key)
      if (!previous || (!previous.fixed && !previous.group?.anchor)) continue
      const binding = newBindings.get(previous.id) ?? (previous.fixed ? deadlinePositions(graph).find(position => position.bindings[0].eventDayId === graph.eventDays.at(-1)?.id && position.fixed)?.bindings[0] : undefined)
      if (binding && (previous.offsetDays !== binding.offsetDays || previous.eventDayId !== binding.eventDayId)) graph.taskAnchors[step.key] = anchorForDeadline(binding)
    }
  }
  return graph
}
