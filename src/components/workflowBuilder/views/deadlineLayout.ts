import type { StepTemplate } from "../../../data/types"
import { deadlineGroupLabel, deadlineGroupOf, setTaskDeadlineGroup, sortedDeadlineGroups, taskClusters, type DeadlineGroup } from "../../../engine/deadlineGroups"
import { workflowMilestoneSteps } from "../../../engine/workflowMilestones"
import { isAsuStep } from "../../../engine/workflowPolicy"
import type { BuilderSnapshot } from "../model"
import { moveMilestoneTask } from "../milestoneCommands"

/**
 * Pure layout for the three deadline views (Compact, Detailed, Milestone) of one workflow draft. Every view reads the same
 * BuilderSnapshot; nothing here stores a cluster or a date. Team Route ≠ Task Dependency: "waits for" and "unlocks" come
 * from workflowMilestoneSteps, which with `routeDependencies: false` is the explicit Waits for list only.
 */
export type DeadlineViewMode = "compact" | "detailed" | "milestone"
export interface ViewTeam { id: string; name: string }
/** A team row; `tone` is the `wfx-tone-*` suffix by the team's position in the organization's list ("none" without a team). */
export interface ViewRow extends ViewTeam { tone: string }
export interface ViewColumn { group: DeadlineGroup; label: string; eventDay: boolean }

/** Tasks whose team is not in the list are shown in one muted row, so no task disappears from a view. */
export const NO_TEAM_ID = ""
export const MAX_CELL_CARDS = 2

export const cellId = (teamId: string, groupId: string) => `${teamId}\u0000${groupId}`
const toneOf = (teams: readonly ViewTeam[], teamId: string) => { const at = teams.findIndex(team => team.id === teamId); return at < 0 ? "none" : String(at % 6) }

/** Team rows in organization order, filtered by the team filter (`null` is All). */
export function viewRows(snapshot: BuilderSnapshot, teams: readonly ViewTeam[], filter: string | null): ViewRow[] {
  const known = new Set(teams.map(team => team.id))
  const orphan = snapshot.steps.some(step => !known.has(snapshot.stepTeams[step.key] ?? NO_TEAM_ID))
  const rows: ViewRow[] = [...teams.map(team => ({ ...team, tone: toneOf(teams, team.id) })), ...(orphan ? [{ id: NO_TEAM_ID, name: "No team", tone: "none" }] : [])]
  return filter === null ? rows : rows.filter(row => row.id === filter)
}

const rowOf = (snapshot: BuilderSnapshot, teams: readonly ViewTeam[], key: string) => {
  const team = snapshot.stepTeams[key] ?? NO_TEAM_ID
  return teams.some(item => item.id === team) ? team : NO_TEAM_ID
}

/** Team × group → task keys, in the authored task order. Only rows that pass the filter are included. */
export function viewCells(snapshot: BuilderSnapshot, teams: readonly ViewTeam[], filter: string | null): Map<string, string[]> {
  const graph = snapshot.milestoneGraph, cells = new Map<string, string[]>()
  if (!graph?.deadlineGroups) return cells
  const rowIds = new Set(viewRows(snapshot, teams, filter).map(row => row.id))
  const stepTeams = Object.fromEntries(snapshot.steps.map(step => [step.key, rowOf(snapshot, teams, step.key)]))
  for (const cluster of taskClusters(snapshot.steps, graph, stepTeams)) if (rowIds.has(cluster.teamId)) cells.set(cellId(cluster.teamId, cluster.groupId), cluster.stepKeys)
  return cells
}

/**
 * Columns for a view. Compact hides a group with no visible task, except the event day (T0), which always shows.
 * Detailed and Milestone show every group, including empty ones the author has just made.
 */
export function viewColumns(snapshot: BuilderSnapshot, mode: DeadlineViewMode, teams: readonly ViewTeam[], filter: string | null): ViewColumn[] {
  const graph = snapshot.milestoneGraph
  if (!graph?.deadlineGroups) return []
  const used = new Set([...viewCells(snapshot, teams, filter).keys()].map(id => id.split("\u0000")[1]))
  return sortedDeadlineGroups(graph)
    .filter(group => mode !== "compact" || group.offsetDays === 0 || used.has(group.id))
    .map(group => ({ group, label: deadlineGroupLabel(group.offsetDays), eventDay: group.offsetDays === 0 }))
}

/** At most two cards show unless the cell is expanded or holds the selected task. */
export function visibleCellKeys(keys: readonly string[], expanded: boolean, selected: string | null, max = MAX_CELL_CARDS): { shown: string[]; hidden: number } {
  if (expanded || keys.length <= max || (selected !== null && keys.includes(selected))) return { shown: [...keys], hidden: 0 }
  return { shown: keys.slice(0, max), hidden: keys.length - max }
}

export interface MilestoneBlock { row: ViewRow; stepKeys: string[] }
export interface MilestoneSection { column: ViewColumn; blocks: MilestoneBlock[] }

/** Every group in order; inside it one block per team that has tasks there (empty teams are left out). */
export function milestoneSections(snapshot: BuilderSnapshot, teams: readonly ViewTeam[], filter: string | null): MilestoneSection[] {
  const cells = viewCells(snapshot, teams, filter), rows = viewRows(snapshot, teams, filter)
  return viewColumns(snapshot, "milestone", teams, filter).map(column => ({
    column,
    blocks: rows.flatMap(row => { const stepKeys = cells.get(cellId(row.id, column.group.id)); return stepKeys?.length ? [{ row, stepKeys }] : [] }),
  }))
}

export interface Related { waitsFor: Set<string>; unlocks: Set<string> }
/** The selected task's direct prerequisites ("waits for") and the tasks that wait for it ("unlocks"). */
export function relatedKeys(snapshot: BuilderSnapshot, selected: string | null): Related {
  const related: Related = { waitsFor: new Set(), unlocks: new Set() }
  if (!selected || !snapshot.steps.some(step => step.key === selected)) return related
  const steps = snapshot.milestoneGraph ? workflowMilestoneSteps(snapshot.steps, snapshot.milestoneGraph) : snapshot.steps
  for (const step of steps) {
    if (step.key === selected) for (const id of step.dependsOn ?? []) related.waitsFor.add(id)
    else if (step.dependsOn?.includes(selected)) related.unlocks.add(step.key)
  }
  return related
}

export type Relation = "selected" | "waits-for" | "unlocks" | "dimmed" | null
/** How one task (or a group of tasks) relates to the selection. `null` when nothing is highlighted. */
export function relationOf(keys: readonly string[], selected: string | null, related: Related, active: boolean): Relation {
  if (!active || !selected) return null
  if (keys.includes(selected)) return "selected"
  if (keys.some(key => related.waitsFor.has(key))) return "waits-for"
  if (keys.some(key => related.unlocks.has(key))) return "unlocks"
  return "dimmed"
}

export interface Station { groupId: string; column: number; stepKeys: string[]; count: number; allConditional: boolean; hasAsu: boolean }
export interface StationRow { row: ViewRow; stations: Station[]; lineStart: number | null; lineEnd: number | null }

/** Compact (metro) rows: one station per non-empty cell; the team line runs from its first to its last station (column indexes). */
export function compactStations(snapshot: BuilderSnapshot, teams: readonly ViewTeam[], filter: string | null): { columns: ViewColumn[]; rows: StationRow[] } {
  const columns = viewColumns(snapshot, "compact", teams, filter), cells = viewCells(snapshot, teams, filter)
  const byKey = new Map(snapshot.steps.map(step => [step.key, step]))
  const rows = viewRows(snapshot, teams, filter).map(row => {
    const stations = columns.flatMap((column, index) => {
      const stepKeys = cells.get(cellId(row.id, column.group.id)) ?? []
      if (!stepKeys.length) return []
      const items = stepKeys.map(key => byKey.get(key)!).filter(Boolean)
      return [{ groupId: column.group.id, column: index, stepKeys, count: stepKeys.length, allConditional: items.every(step => !!step.cond), hasAsu: items.some(isAsuStep) }]
    })
    return { row, stations, lineStart: stations[0]?.column ?? null, lineEnd: stations.at(-1)?.column ?? null }
  })
  return { columns, rows }
}

/** Each task's group id, for the "+ Task" default and the conflict chip. */
export const groupIdOf = (snapshot: BuilderSnapshot, key: string | null): string | null =>
  key && snapshot.milestoneGraph ? deadlineGroupOf(snapshot.milestoneGraph, key)?.id ?? null : null

export interface MoveResult { snapshot: BuilderSnapshot; error: string | null; warning: string | null; changed: boolean }

/**
 * Change one task's team. TODO: use setMilestoneTaskTeam from milestoneCommands once it exists. Until then a task joins an
 * existing route of the new team through moveMilestoneTask (routes are display only, so no prerequisite changes), and when
 * the team has no route yet only stepTeams changes.
 */
function setTaskTeam(snapshot: BuilderSnapshot, key: string, teamId: string): BuilderSnapshot {
  if ((snapshot.stepTeams[key] ?? NO_TEAM_ID) === teamId) return snapshot
  const branch = teamId ? snapshot.milestoneGraph?.teamBranches.find(item => item.teamId === teamId) : undefined
  if (branch) {
    const moved = moveMilestoneTask(snapshot, key, branch.id)
    if (moved.stepTeams[key] === teamId) return moved
  }
  const stepTeams = { ...snapshot.stepTeams }
  if (teamId) stepTeams[key] = teamId
  else delete stepTeams[key]
  return { ...snapshot, stepTeams }
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`

/**
 * Move tasks to one team × group cell as one snapshot (one Undo). A school (ASU) task keeps its rule date: alone it is refused
 * when the group would change; in a cluster it stays where it is. A later group returns the engine's warning.
 */
export function moveTasksToCell(snapshot: BuilderSnapshot, keys: readonly string[], teamId: string | null, groupId: string): MoveResult {
  const graph = snapshot.milestoneGraph
  if (!graph?.deadlineGroups?.some(group => group.id === groupId)) return { snapshot, error: "Choose an existing deadline group.", warning: null, changed: false }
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
    if (isAsuStep(step)) continue
    const result = setTaskDeadlineGroup(next.steps, next.milestoneGraph!, step.key, groupId)
    if (result.error) return { snapshot, error: result.error, warning: null, changed: false }
    if (result.warning) warnings.push(result.warning)
    if (result.graph !== next.milestoneGraph) next = { ...next, milestoneGraph: result.graph }
  }
  const label = deadlineGroupLabel(graph.deadlineGroups.find(group => group.id === groupId)!.offsetDays)
  const parts = [warnings.length === 1 ? warnings[0] : warnings.length ? `${plural(warnings.length, "task")} are now due later, at ${label}.` : null,
    staying.length ? `${plural(staying.length, "school deadline")} stayed on the rule date.` : null].filter(Boolean)
  return { snapshot: next, error: null, warning: parts.length ? parts.join(" ") : null, changed: next !== snapshot }
}
