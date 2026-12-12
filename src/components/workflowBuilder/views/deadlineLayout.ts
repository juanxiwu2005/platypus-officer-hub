import type { StepTemplate, WorkflowMilestoneGraph } from "../../../data/types"
import { deadlineBinding, deadlineGroupOf, displayTaskOrder, setTaskDeadlineGroup, sortedDeadlineGroups, taskClusters } from "../../../engine/deadlineGroups"
import { isAsuStep } from "../../../engine/workflowPolicy"
import type { BuilderSnapshot } from "../model"
import { setMilestoneTaskTeam } from "../milestoneCommands"
import { teamTone } from "../../../engine/teamOrgChart"

/** Shared projection for the Milestones and Lanes views. */
export interface ViewTeam { id: string; name: string; tone?: number }
/** A team row; `tone` is the `wfx-tone-*` suffix of the team's colour (teamTone; "none" without a team). */
export interface ViewRow extends Omit<ViewTeam, "tone"> { tone: string }
export interface ViewColumn { group: ReturnType<typeof sortedDeadlineGroups>[number]; label: string; eventDay: boolean }

/** Tasks whose team is not in the list are shown in one muted row, so no task disappears from a view. */
export const NO_TEAM_ID = ""

export const cellId = (teamId: string, groupId: string) => `${teamId}\u0000${groupId}`
/** The team's chosen colour, else its position (teamTone), the same colour as People & teams. */
const toneOf = (teams: readonly ViewTeam[], teamId: string) => String(teamTone(teams, teamId) ?? "none")

/** Team rows in organization order, filtered by the team filter (an empty selection is All). */
export function viewRows(snapshot: BuilderSnapshot, teams: readonly ViewTeam[], filter: readonly string[]): ViewRow[] {
  const known = new Set(teams.map(team => team.id))
  const orphan = snapshot.steps.some(step => !known.has(snapshot.stepTeams[step.key] ?? NO_TEAM_ID))
  const rows: ViewRow[] = [...teams.map(team => ({ ...team, tone: toneOf(teams, team.id) })), ...(orphan ? [{ id: NO_TEAM_ID, name: "No team", tone: "none" }] : [])]
  return filter.length ? rows.filter(row => filter.includes(row.id)) : rows
}

const rowOf = (snapshot: BuilderSnapshot, teams: readonly ViewTeam[], key: string) => {
  const team = snapshot.stepTeams[key] ?? NO_TEAM_ID
  return teams.some(item => item.id === team) ? team : NO_TEAM_ID
}

/** Team × group → task keys, in the authored task order. Only rows that pass the filter are included. */
export function viewCells(snapshot: BuilderSnapshot, teams: readonly ViewTeam[], filter: readonly string[]): Map<string, string[]> {
  const graph = snapshot.milestoneGraph, cells = new Map<string, string[]>()
  if (!graph?.deadlineGroups) return cells
  const rowIds = new Set(viewRows(snapshot, teams, filter).map(row => row.id))
  const stepTeams = Object.fromEntries(snapshot.steps.map(step => [step.key, rowOf(snapshot, teams, step.key)]))
  for (const cluster of taskClusters(snapshot.steps, graph, stepTeams)) if (rowIds.has(cluster.teamId)) cells.set(cellId(cluster.teamId, cluster.groupId), cluster.stepKeys)
  return cells
}

/** Every deadline group in chronological order, including empty groups. */
export function viewColumns(graph: WorkflowMilestoneGraph | undefined): ViewColumn[] {
  return graph ? sortedDeadlineGroups(graph).map(group => ({ group, label: group.label, eventDay: group.fixed })) : []
}

export interface MilestoneBlock { row: ViewRow; stepKeys: string[] }
export interface MilestoneSection { column: ViewColumn; blocks: MilestoneBlock[] }

/** Every group in order; inside it one block per team that has tasks there (empty teams are left out). */
export function milestoneSections(snapshot: BuilderSnapshot, teams: readonly ViewTeam[], filter: readonly string[]): MilestoneSection[] {
  const cells = viewCells(snapshot, teams, filter), rows = viewRows(snapshot, teams, filter)
  return viewColumns(snapshot.milestoneGraph).map(column => ({
    column,
    blocks: rows.flatMap(row => { const stepKeys = cells.get(cellId(row.id, column.group.id)) ?? []; return stepKeys.length ? [{ row, stepKeys }] : [] }),
  }))
}

export function taskOrderArrow(event: { altKey: boolean; key: string; preventDefault: () => void }, order: readonly string[], task: string, reorder?: (key: string, target: string, before: boolean) => void) {
  if (!event.altKey || !["ArrowUp", "ArrowDown"].includes(event.key) || !reorder) return
  const before = event.key === "ArrowUp"
  const target = order[order.indexOf(task) + (before ? -1 : 1)]
  if (target) { event.preventDefault(); reorder(task, target, before) }
}

export function reorderTaskInCell(snapshot: BuilderSnapshot, key: string, target: string, before: boolean): BuilderSnapshot {
  const graph = snapshot.milestoneGraph
  if (!graph || key === target || (snapshot.stepTeams[key] ?? "") !== (snapshot.stepTeams[target] ?? "")) return snapshot
  const group = deadlineGroupOf(graph, key)
  if (!group || group.id !== deadlineGroupOf(graph, target)?.id) return snapshot
  const previous = displayTaskOrder(snapshot.steps, graph)
  const order = previous.filter(item => item !== key)
  order.splice(order.indexOf(target) + (before ? 0 : 1), 0, key)
  const keys = previous.filter(item => (snapshot.stepTeams[item] ?? "") === (snapshot.stepTeams[key] ?? "") && deadlineGroupOf(graph, item)?.id === group.id)
  const nextKeys = order.filter(item => keys.includes(item))
  return nextKeys.every((item, index) => item === keys[index]) ? snapshot : { ...snapshot, milestoneGraph: { ...graph, taskDisplayOrder: order } }
}

export interface MoveResult { snapshot: BuilderSnapshot; error: string | null; warning: string | null; changed: boolean }

/** Change one task's team. "No team" only clears the mapping; a real team goes through the route-aware command. */
function setTaskTeam(snapshot: BuilderSnapshot, key: string, teamId: string): BuilderSnapshot {
  if ((snapshot.stepTeams[key] ?? NO_TEAM_ID) === teamId) return snapshot
  if (teamId) return setMilestoneTaskTeam(snapshot, key, teamId)
  const stepTeams = { ...snapshot.stepTeams }
  delete stepTeams[key]
  return { ...snapshot, stepTeams }
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`

/**
 * Move tasks to one team × group cell as one snapshot (one Undo). A school (ASU) task keeps its rule date: alone it is refused
 * when the group would change; in a cluster it stays where it is. A later group returns the engine's warning.
 */
export function moveTasksToCell(snapshot: BuilderSnapshot, keys: readonly string[], teamId: string | null, groupId: string): MoveResult {
  const graph = snapshot.milestoneGraph
  if (!graph || !deadlineBinding(graph, groupId)) return { snapshot, error: "Choose an existing deadline group.", warning: null, changed: false }
  const byKey = new Map(snapshot.steps.map(step => [step.key, step]))
  const movable: StepTemplate[] = [], staying: StepTemplate[] = []
  for (const key of keys) {
    const step = byKey.get(key)
    if (!step) continue
    if (isAsuStep(step) && deadlineGroupOf(graph, key)?.id !== groupId) staying.push(step)
    else movable.push(step)
  }
  if (!movable.length) return { snapshot, error: staying.length ? "School deadlines come from the rule engine." : "Choose a task to move.", warning: null, changed: false }
  let next = snapshot
  const warnings: string[] = []
  for (const step of movable) {
    if (teamId !== null) next = setTaskTeam(next, step.key, teamId)
    if (isAsuStep(step) || deadlineGroupOf(next.milestoneGraph!, step.key)?.id === groupId) continue
    const result = setTaskDeadlineGroup(next.steps, next.milestoneGraph!, step.key, groupId)
    if (result.error) return { snapshot, error: result.error, warning: null, changed: false }
    if (result.warning) warnings.push(result.warning)
    if (result.graph !== next.milestoneGraph) next = { ...next, milestoneGraph: result.graph }
  }
  const label = deadlineBinding(graph, groupId)!.label
  const parts = [warnings.length === 1 ? warnings[0] : warnings.length ? `${plural(warnings.length, "task")} are now due later, at ${label}.` : null,
    staying.length ? `${plural(staying.length, "school deadline")} stayed on the rule date.` : null].filter(Boolean)
  return { snapshot: next, error: null, warning: parts.length ? parts.join(" ") : null, changed: next !== snapshot }
}
