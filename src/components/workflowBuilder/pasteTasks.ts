import { DEFAULT_DEADLINE_GROUP_OFFSETS, deadlineGroupLabel, deadlineTaskBinding, setTaskDeadlineGroup, sortedDeadlineGroups } from "../../engine/deadlineGroups"
import { MAX_STEPS } from "../../engine/workflow"
import { placementOf } from "../../engine/workflowBranches"
import { taskCalendarOffset, WORKFLOW_DAY_ONE, WORKFLOW_START } from "../../engine/workflowMilestones"
import type { StepTemplate } from "../../data/types"
import { addMilestoneBranch, addMilestoneTask, ensureMilestoneSnapshot, syncMilestoneSnapshot } from "./milestoneCommands"
import type { BuilderSnapshot } from "./model"

/** "Paste tasks" (REVIEW §4) adds at most this many lines at once. */
export const MAX_PASTED_TASKS = 40

/** One task per line; blank lines and list markers ("-", "*", "•", "1.") are dropped. */
export function pastedTitles(text: string): string[] {
  return text.split(/\r?\n/).map(line => line.trim().replace(/^(?:[-*•]|\d+[.)])\s+/, "").trim()).filter(Boolean)
}

/** A deadline the dialog offers: a deadline group, or (before a workflow uses groups) a day offset from the event. */
export interface PasteDeadline { value: string; label: string; offsetDays: number }

export function pasteDeadlines(snapshot: BuilderSnapshot): PasteDeadline[] {
  const graph = snapshot.milestoneGraph
  if (graph?.deadlineGroups) return sortedDeadlineGroups(graph).flatMap(position => position.bindings.map(group => ({ value: group.id, label: group.label, offsetDays: group.offsetDays })))
  return DEFAULT_DEADLINE_GROUP_OFFSETS.map(offset => ({ value: `offset:${offset}`, label: deadlineGroupLabel(offset), offsetDays: offset }))
}

/** The selected task's deadline, else the last one a week or more before the event. */
export function defaultPasteDeadline(snapshot: BuilderSnapshot, selected: string | null): string {
  const options = pasteDeadlines(snapshot), graph = snapshot.milestoneGraph
  const own = selected && graph ? (graph.deadlineGroups ? deadlineTaskBinding(graph, selected)?.id : (() => { const offset = taskCalendarOffset(graph, selected); return offset === null ? undefined : options.find(item => item.offsetDays === offset)?.value })()) : undefined
  return own ?? [...options].reverse().find(item => item.offsetDays <= -7)?.value ?? options[0]?.value ?? ""
}

/** A pasted or row-added task is plain: no inherited owner, condition or situation. Its team gives it an owner (teamOwner.ts). */
export function plainTask(step: StepTemplate, title?: string): StepTemplate {
  const { cond: _cond, customCond: _custom, ...rest } = step
  void _cond; void _custom
  return { ...rest, ...(title !== undefined ? { title } : {}), ownerRoleId: null, stepKind: "core", placement: { branchId: "main", order: placementOf(step).order }, dependsOn: [] }
}

export interface PasteResult { snapshot: BuilderSnapshot; keys: string[]; error: string | null }

/**
 * Adds one task per title to one team at one deadline, as one snapshot (one Undo). It creates no Waits for links and changes no
 * existing task (REVIEW §4: the former Quick entry chained new tasks and rewired old ones).
 */
export function pasteTasks(snapshot: BuilderSnapshot, titles: readonly string[], teamId: string, deadline: string): PasteResult {
  const fail = (error: string): PasteResult => ({ snapshot, keys: [], error })
  if (!titles.length) return fail("Enter at least one task name.")
  if (titles.length > MAX_PASTED_TASKS) return fail(`Paste up to ${MAX_PASTED_TASKS} tasks at a time.`)
  if (titles.some(title => title.length > 120)) return fail("Keep task names to 120 characters.")
  if (titles.length + snapshot.steps.length > MAX_STEPS) return fail(`A workflow can have up to ${MAX_STEPS} tasks.`)
  if (!teamId) return fail("Choose a team.")
  const choice = pasteDeadlines(snapshot).find(item => item.value === deadline)
  if (!choice) return fail("Choose a deadline.")
  let next = ensureMilestoneSnapshot(snapshot)
  const graph = next.milestoneGraph!
  let branch = graph.teamBranches.find(item => item.teamId === teamId && item.fromId === WORKFLOW_START) ?? graph.teamBranches.find(item => item.teamId === teamId)
  if (!branch) {
    next = addMilestoneBranch(next, { teamId, fromId: WORKFLOW_START, toId: graph.spine.find(id => id !== WORKFLOW_START) ?? WORKFLOW_DAY_ONE })
    branch = next.milestoneGraph!.teamBranches.at(-1)
  }
  if (!branch) return fail("Choose a team.")
  const keys: string[] = []
  for (const title of titles) {
    const added = addMilestoneTask(next, branch.id)
    const fresh = added.steps.find(step => !next.steps.some(previous => previous.key === step.key))
    if (!fresh) return fail("Could not add these tasks.")
    keys.push(fresh.key)
    next = { ...added, steps: added.steps.map(step => step.key === fresh.key ? plainTask(step, title) : step) }
  }
  next = syncMilestoneSnapshot(snapshot, next)
  let placed = next.milestoneGraph!
  for (const key of keys) {
    if (placed.deadlineGroups) {
      const result = setTaskDeadlineGroup(next.steps, placed, key, choice.value)
      if (result.error) return fail(result.error)
      placed = result.graph
    } else placed = { ...placed, taskAnchors: { ...placed.taskAnchors, [key]: { eventDayId: placed.eventDays[0]?.id ?? WORKFLOW_DAY_ONE, offsetDays: choice.offsetDays, unit: "calendar" } } }
  }
  return { snapshot: { ...next, milestoneGraph: placed }, keys, error: null }
}
