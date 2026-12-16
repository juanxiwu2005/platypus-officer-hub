import type { WorkflowMilestoneGraph } from "../data/types"

export type DeadlineGroup = NonNullable<WorkflowMilestoneGraph["deadlineGroups"]>[number]
type TaskAnchor = WorkflowMilestoneGraph["taskAnchors"][string]
export const EVENT_DAY_GROUP_ID = "group-event-day"
export const WORKFLOW_DAY_IDS = ["__event__", "__event2__", "__event3__"] as const

export interface DeadlineBinding {
  id: string
  label: string
  offsetDays: number
  eventDayId: string
  relativeOffset: number
  fixed: boolean
  group?: DeadlineGroup
}

export interface DeadlinePosition {
  id: string
  label: string
  offsetDays: number
  fixed: boolean
  bindings: DeadlineBinding[]
}

export const deadlineGroupLabel = (offsetDays: number): string =>
  offsetDays === 0 ? "T0" : offsetDays < 0 ? `T−${-offsetDays}` : `T+${offsetDays}`

export function authoredDeadlineBinding(graph: WorkflowMilestoneGraph, group: DeadlineGroup): DeadlineBinding {
  const day = group.anchor === "event-end" ? graph.eventDays.at(-1)! : graph.eventDays[0]
  const label = group.anchor === "event-end" ? `${group.offsetDays} ${group.offsetDays === 1 ? "day" : "days"} after the event` : deadlineGroupLabel(group.offsetDays)
  return { id: group.id, label, offsetDays: day.offsetDays + group.offsetDays, eventDayId: day.id, relativeOffset: group.offsetDays, fixed: false, group }
}

/** Each event day is a fixed group. The legacy zero-offset group supplies Day 1's original ID. */
export function deadlinePositions(graph: WorkflowMilestoneGraph): DeadlinePosition[] {
  if (!graph.deadlineGroups) return []
  const dayOneId = graph.deadlineGroups.find(group => !group.anchor && group.offsetDays === 0)?.id ?? EVENT_DAY_GROUP_ID
  const byOffset = new Map<number, DeadlinePosition>()
  const add = (binding: DeadlineBinding) => {
    const existing = byOffset.get(binding.offsetDays)
    if (existing) existing.bindings.push(binding)
    else byOffset.set(binding.offsetDays, { id: binding.id, label: binding.label, offsetDays: binding.offsetDays, fixed: binding.fixed, bindings: [binding] })
  }
  for (const [index, day] of graph.eventDays.entries()) {
    add({ id: index === 0 ? dayOneId : day.id, label: graph.eventDays.length === 1 ? "Event day" : `Day ${index + 1}`, offsetDays: day.offsetDays, eventDayId: day.id, relativeOffset: 0, fixed: true })
  }
  for (const group of graph.deadlineGroups) if (group.id !== dayOneId) add(authoredDeadlineBinding(graph, group))
  return [...byOffset.values()].sort((a, b) => a.offsetDays - b.offsetDays)
}

export function deadlineBinding(graph: WorkflowMilestoneGraph, groupId: string): DeadlineBinding | undefined {
  return deadlinePositions(graph).flatMap(position => position.bindings).find(binding => binding.id === groupId)
}

export function anchorForDeadline(binding: DeadlineBinding): TaskAnchor {
  return { eventDayId: binding.eventDayId, offsetDays: binding.relativeOffset, unit: "calendar", ...(!binding.fixed && binding.group?.anchor ? { deadlineGroupId: binding.id } : {}) }
}

/** An explicit binding keeps two groups sharing a date distinct. Older anchors infer their group without a rewrite. */
export function deadlineTaskBinding(graph: WorkflowMilestoneGraph, key: string): DeadlineBinding | undefined {
  const anchor = graph.taskAnchors[key]
  if (!anchor || anchor.unit === "business") return undefined
  const positions = deadlinePositions(graph)
  if (anchor.deadlineGroupId) return positions.flatMap(position => position.bindings).find(binding => binding.id === anchor.deadlineGroupId)
  const day = graph.eventDays.find(item => item.id === anchor.eventDayId)
  if (!day) return undefined
  const position = positions.find(item => item.offsetDays === day.offsetDays + anchor.offsetDays)
  if (!position) return undefined
  return position.bindings.find(binding => binding.eventDayId === anchor.eventDayId && binding.relativeOffset === anchor.offsetDays) ?? position.bindings[0]
}
