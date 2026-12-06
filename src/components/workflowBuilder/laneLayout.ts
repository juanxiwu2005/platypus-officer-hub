import type { StepTemplate, WorkflowMilestoneGraph } from "../../data/types"
import { MAIN_LINE } from "./milestoneCommands"
import { cellId, viewCells, viewColumns, viewRows, type ViewRow, type ViewTeam } from "./views/deadlineLayout"
import { WORKFLOW_DONE, WORKFLOW_START } from "../../engine/workflowMilestones"

export type LaneBranch = WorkflowMilestoneGraph["teamBranches"][number]
export type LaneSide = "above" | "below"
export interface LaneStation { id: string; title: string; kind: "endpoint" | "day" | "task"; x: number; y: number; step?: StepTemplate; dayIndex?: number }
/** `row` is the wrapped dot row inside its lane (0 unless the branch has more than LANE_MAX steps). */
export interface LanePoint { step: StepTemplate; branchId: string; x: number; y: number; row: number; col: number; index: number }
export interface Lane { branch: LaneBranch; side: LaneSide; stack: number; x: number; y: number; width: number; height: number; rows: number; points: LanePoint[]; path: string }
/** `dotY` is the distance from a lane card's top to its first dot row for this layout's spacing. */
export interface LaneLayout { width: number; height: number; mainY: number; dotY: number; stations: LaneStation[]; lanes: Lane[]; points: LanePoint[]; unplaced: StepTemplate[] }
export interface LaneDropTarget { branchId: string; targetId?: string; before?: boolean }

/** A branch stays on one horizontal row up to this many steps; only longer branches wrap. */
export const LANE_MAX = 10
export const COL = 108
export const EDGE = 44
export const LANE_HEIGHT = 112
export const LANE_GAP = 16
/** Distance from a lane card's top to its first dot centre, and between wrapped dot rows. */
export const LANE_DOT_Y = 57
/** Branch curves reach the dot row just inside the card edge, clear of the team pill. */
const ROW_STEP = 84, RETURN_EXTRA = 16, CURVE_IN = 10
const MARGIN_X = 64, TOP_PAD = 16, BOTTOM_PAD = 24, ABOVE_CLEARANCE = 56, BELOW_CLEARANCE = 72, LANE_INSET = 24

/** Gaps between dots, lane cards and the main line. "compact" is the Settings workflow canvas (Juanxi 2026-12-02: option A,
    tighter gaps with dots still spread evenly along each branch); Plan's execution chart keeps "standard" for its taller date-carrying dots. */
export type LaneSpacing = "standard" | "compact"
/** `minSpan` keeps a short Settings lane wide enough for its team pill, move arrows and + button. */
const SPACING: Record<LaneSpacing, { col: number; laneHeight: number; laneGap: number; dotY: number; above: number; below: number; minSpan: number }> = {
  standard: { col: COL, laneHeight: LANE_HEIGHT, laneGap: LANE_GAP, dotY: LANE_DOT_Y, above: ABOVE_CLEARANCE, below: BELOW_CLEARANCE, minSpan: 0 },
  compact: { col: 96, laneHeight: 100, laneGap: 8, dotY: 46, above: 36, below: 48, minSpan: 300 },
}
const round = (value: number) => Math.round(value * 100) / 100

/** Spacing depends only on readable dot spacing per branch, never on a duration or task status. */
export function buildLaneLayout(steps: readonly StepTemplate[], graph: WorkflowMilestoneGraph, options: { availableWidth?: number; spacing?: LaneSpacing } = {}): LaneLayout {
  const gap = SPACING[options.spacing ?? "standard"]
  const laneHeight = (rows: number) => gap.laneHeight + (rows - 1) * ROW_STEP + (rows > 1 && rows % 2 === 0 ? RETURN_EXTRA : 0)
  const byKey = new Map(steps.map(step => [step.key, step])), indices = new Map(graph.spine.map((id, index) => [id, index]))
  const intervals = graph.teamBranches.flatMap(branch => {
    const start = indices.get(branch.fromId), end = indices.get(branch.toId)
    return start !== undefined && end !== undefined && start < end ? [{ branch, start, end }] : []
  })
  // Only real, not-yet-placed tasks become dots; duplicates and missing references fall through to `unplaced`.
  const placed = new Set(graph.spine.filter(id => byKey.has(id)))
  const branchSteps = new Map(intervals.map(({ branch }) => [branch.id, branch.stepIds.flatMap(key => {
    const step = byKey.get(key)
    if (!step || placed.has(key)) return []
    placed.add(key)
    return [step]
  })]))

  const widths = Array.from({ length: Math.max(0, graph.spine.length - 1) }, () => gap.col)
  for (const { branch, start, end } of intervals) {
    const count = branchSteps.get(branch.id)!.length
    const desired = Math.max(gap.minSpan, Math.min(LANE_MAX, Math.max(1, count)) * gap.col + 2 * EDGE)
    const extra = desired - widths.slice(start, end).reduce((total, width) => total + width, 0)
    if (extra > 0) for (let index = start; index < end; index++) widths[index] += extra / (end - start)
  }
  const natural = widths.reduce((total, width) => total + width, 0)
  const target = (options.availableWidth ?? 0) - 2 * MARGIN_X
  if (natural > 0 && target > natural) for (let index = 0; index < widths.length; index++) widths[index] *= target / natural
  const positions = new Map<string, number>()
  let cursor = MARGIN_X
  graph.spine.forEach((id, index) => { positions.set(id, round(cursor)); cursor += widths[index] ?? 0 })
  const stretched = natural > 0 && target > natural
  if (stretched) positions.set(graph.spine.at(-1)!, round(options.availableWidth! - MARGIN_X))
  const width = stretched ? options.availableWidth! : round(cursor + MARGIN_X)
  const xOf = (id: string) => positions.get(id) ?? MARGIN_X

  // Automatic: each branch goes to the shorter side; a row on that side is reused when its intervals do not overlap.
  // Hand-set (any branch has `side`): lanes keep their side and top-to-bottom `order`, still sharing a row with the
  // previous lane when they do not overlap; branches without a side yet are added on the outer edge of the shorter side.
  type Row = { spans: { start: number; end: number }[]; height: number }
  const sides: Record<LaneSide, Row[]> = { above: [], below: [] }
  const stackHeight = (rows: Row[]) => rows.reduce((total, row) => total + row.height, 0) + Math.max(0, rows.length - 1) * gap.laneGap
  const sized = intervals.map(item => { const rows = Math.max(1, Math.ceil(branchSteps.get(item.branch.id)!.length / LANE_MAX)); return { ...item, rows, height: laneHeight(rows) } })
  type Sized = typeof sized[number]
  const manual = sized.some(item => item.branch.side)
  const floor: Record<LaneSide, number> = { above: 0, below: 0 }
  const free = (side: LaneSide, item: Sized) => {
    for (let at = floor[side]; at < sides[side].length; at++) if (sides[side][at].spans.every(span => item.end <= span.start || item.start >= span.end)) return at
    return -1
  }
  const put = (item: Sized, side: LaneSide) => {
    const at = free(side, item), index = at < 0 ? sides[side].length : at
    const row = sides[side][index] ?? (sides[side][index] = { spans: [], height: 0 })
    row.spans.push({ start: item.start, end: item.end }); row.height = Math.max(row.height, item.height)
    if (manual) floor[side] = index
    return { side, stack: index }
  }
  // Pick the side whose total height grows least; reusing a free row costs nothing. Ties prefer reuse, then the shorter side, then above.
  const shorter = (item: Sized): LaneSide => {
    const grown = (side: LaneSide) => {
      const at = free(side, item), rowsOf = sides[side]
      return at < 0 ? stackHeight(rowsOf) + (rowsOf.length ? gap.laneGap : 0) + item.height : stackHeight(rowsOf) + Math.max(0, item.height - rowsOf[at].height)
    }
    const above = grown("above"), below = grown("below"), reuses = (side: LaneSide) => free(side, item) >= 0
    return below < above || (below === above && (reuses("below") !== reuses("above") ? reuses("below") : stackHeight(sides.below) < stackHeight(sides.above))) ? "below" : "above"
  }
  const placedAt = new Map<string, { side: LaneSide; stack: number }>()
  if (manual) {
    const rank = (item: Sized) => item.branch.order ?? Number.MAX_SAFE_INTEGER
    const fixed = sized.filter(item => item.branch.side).sort((a, b) => rank(a) - rank(b))
    // Rows are filled from the main line outwards: above lanes bottom-up, below lanes top-down.
    for (const item of [...fixed.filter(entry => entry.branch.side === "above").reverse(), ...fixed.filter(entry => entry.branch.side === "below")]) placedAt.set(item.branch.id, put(item, item.branch.side!))
    for (const item of sized) if (!item.branch.side) placedAt.set(item.branch.id, put(item, shorter(item)))
  } else for (const item of sized) placedAt.set(item.branch.id, put(item, shorter(item)))
  const assigned = sized.map(item => ({ ...item, ...placedAt.get(item.branch.id)! }))
  const aboveHeight = stackHeight(sides.above), belowHeight = stackHeight(sides.below)
  const mainY = TOP_PAD + aboveHeight + gap.above
  const height = mainY + gap.below + belowHeight + BOTTOM_PAD

  const stations: LaneStation[] = graph.spine.flatMap(id => {
    const step = byKey.get(id), dayIndex = graph.eventDays.findIndex(day => day.id === id)
    const endpoint = id === WORKFLOW_START ? graph.start : id === WORKFLOW_DONE ? graph.done : null
    if (!step && dayIndex < 0 && !endpoint) return []
    return [{ id, title: endpoint?.title ?? step?.title ?? graph.eventDays[dayIndex].title, kind: endpoint ? "endpoint" as const : step ? "task" as const : "day" as const, x: xOf(id), y: mainY, ...(step ? { step } : {}), ...(dayIndex >= 0 ? { dayIndex } : {}) }]
  })

  const lanes: Lane[] = assigned.map(({ branch, rows, height: own, side, stack }) => {
    const from = xOf(branch.fromId), to = xOf(branch.toId), prior = sides[side].slice(0, stack).reduce((total, row) => total + row.height + gap.laneGap, 0)
    const y = side === "above" ? mainY - gap.above - prior - own : mainY + gap.below + prior
    const x = from + LANE_INSET, laneWidth = to - from - 2 * LANE_INSET
    const items = branchSteps.get(branch.id)!, perRow = Math.min(LANE_MAX, Math.max(1, items.length))
    const left = x + EDGE, right = x + laneWidth - EDGE
    const points = items.map((step, index): LanePoint => {
      const row = Math.floor(index / LANE_MAX), slot = index % LANE_MAX, col = row % 2 ? perRow - 1 - slot : slot
      return { step, branchId: branch.id, x: round(perRow === 1 ? x + laneWidth / 2 : left + (right - left) * col / (perRow - 1)), y: y + gap.dotY + row * ROW_STEP, row, col, index }
    })
    return { branch, side, stack, x: round(x), y, width: round(laneWidth), height: own, rows, points, path: lanePath(from, to, mainY, y + gap.dotY, rows, round(x + CURVE_IN), round(x + laneWidth - CURVE_IN)) }
  })
  const points = lanes.flatMap(lane => lane.points)
  return { width, height, mainY, dotY: gap.dotY, stations, lanes, points, unplaced: steps.filter(step => !placed.has(step.key)) }
}

/** Horizontal tangents at both ends make each branch leave and rejoin the main line smoothly. */
function lanePath(from: number, to: number, mainY: number, rowY: number, rows: number, left: number, right: number): string {
  const bend = (left - from) * 0.55
  let path = `M${from} ${mainY} C${round(from + bend)} ${mainY} ${round(left - bend)} ${rowY} ${left} ${rowY}`
  for (let row = 0; row < rows; row++) {
    const lineY = rowY + row * ROW_STEP, edge = row % 2 ? left : right, turn = row % 2 ? -16 : 16
    path += ` H${edge}`
    if (row < rows - 1) path += ` C${edge + turn} ${lineY} ${edge + turn} ${lineY + ROW_STEP} ${edge} ${lineY + ROW_STEP}`
  }
  let exitY = rowY + (rows - 1) * ROW_STEP
  if (rows % 2 === 0) {
    const returnY = exitY + ROW_STEP / 2 + RETURN_EXTRA
    path += ` C${left - 16} ${exitY} ${left - 16} ${returnY} ${left} ${returnY} H${right}`
    exitY = returnY
  }
  return `${path} C${round(right + bend)} ${exitY} ${round(to - bend)} ${mainY} ${to} ${mainY}`
}

/** Accept an empty lane as well as a populated one; shared spine nodes stay on the main line. */
export function laneDropTarget(layout: LaneLayout, stepId: string, x: number, y: number): LaneDropTarget | null {
  const lane = layout.lanes.find(item => x >= item.x && x <= item.x + item.width && y >= item.y && y <= item.y + item.height)
  if (!lane) return null
  const point = lane.points.filter(item => item.step.key !== stepId).sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y))[0]
  return { branchId: lane.branch.id, ...(point ? { targetId: point.step.key, before: point.row % 2 ? x > point.x : x < point.x } : {}) }
}

/** One legal insertion point while a step is dragged; `targetId`/`before` match `moveMilestoneTask`. */
export interface LaneDropSlot { id: string; branchId: string; targetId?: string; before?: boolean; x: number; y: number }

/** Every legal insertion slot for `stepId`: around each lane's dots and between consecutive main-line stations. No-op slots next to the step itself are left out. */
export function laneDropSlots(layout: LaneLayout, stepId: string): LaneDropSlot[] {
  const slots: LaneDropSlot[] = []
  for (const lane of layout.lanes) {
    const points = lane.points, branchId = lane.branch.id
    if (!points.length) { slots.push({ id: `${branchId}:0`, branchId, x: round(lane.x + lane.width / 2), y: lane.y + layout.dotY }); continue }
    const own = points.findIndex(point => point.step.key === stepId)
    // Rows run alternately left-to-right and right-to-left, so "before" and "after" follow the row direction.
    const direction = (point: LanePoint) => point.row % 2 ? -1 : 1
    const spacing = points.length > 1 && points[0].row === points[1].row ? Math.abs(points[1].x - points[0].x) : COL
    const half = Math.min(spacing / 2, EDGE - 8)
    for (let gap = 0; gap <= points.length; gap++) {
      if (own >= 0 && (gap === own || gap === own + 1)) continue
      const next = points[gap], previous = points[gap - 1]
      const position = !previous ? { x: next.x - direction(next) * half, y: next.y }
        : !next ? { x: previous.x + direction(previous) * half, y: previous.y }
        : { x: (previous.x + next.x) / 2, y: (previous.y + next.y) / 2 }
      slots.push({ id: `${branchId}:${gap}`, branchId, ...(next ? { targetId: next.step.key, before: true } : { targetId: previous.step.key, before: false }), x: round(position.x), y: round(position.y) })
    }
  }
  const stations = layout.stations, own = stations.findIndex(station => station.id === stepId)
  for (let index = 0; index < stations.length - 1; index++) {
    if (own >= 0 && (index === own - 1 || index === own)) continue
    const left = stations[index], right = stations[index + 1]
    slots.push({ id: `${MAIN_LINE}:${index}`, branchId: MAIN_LINE, targetId: right.id, before: true, x: round((left.x + right.x) / 2), y: layout.mainY })
  }
  return slots
}

/** The slot closest to a layout point, if it lies within `radius` layout units. */
export function nearestDropSlot(slots: readonly LaneDropSlot[], x: number, y: number, radius: number): LaneDropSlot | null {
  let best: LaneDropSlot | null = null, distance = radius
  for (const slot of slots) {
    const d = Math.hypot(slot.x - x, slot.y - y)
    if (d <= distance) { best = slot; distance = d }
  }
  return best
}

/** Lanes as the reader sees them, top to bottom (left to right within a shared row). */
export function laneOrder(layout: LaneLayout): { id: string; side: LaneSide }[] {
  return [...layout.lanes].sort((a, b) => a.y - b.y || a.x - b.x).map(lane => ({ id: lane.branch.id, side: lane.side }))
}

/**
 * Move one lane a visible step up (-1) or down (1). The lane next to the main line crosses to the other side;
 * otherwise it trades places with its neighbour, skipping trades that leave it where it was (a shared row).
 * Every lane is then written down with its side and rank, so the order stays as set. Null when it cannot move further.
 */
export function moveLane(steps: readonly StepTemplate[], graph: WorkflowMilestoneGraph, branchId: string, direction: -1 | 1, options: { availableWidth?: number; spacing?: LaneSpacing } = {}): WorkflowMilestoneGraph | null {
  const before = buildLaneLayout(steps, graph, options), lane = before.lanes.find(item => item.branch.id === branchId)
  if (!lane) return null
  const list = laneOrder(before)
  const apply = () => ({ ...graph, teamBranches: graph.teamBranches.map(branch => {
    const at = list.findIndex(item => item.id === branch.id)
    return at < 0 ? branch : { ...branch, side: list[at].side, order: at }
  }) })
  for (let tries = 0; tries <= list.length; tries++) {
    const index = list.findIndex(item => item.id === branchId), item = list[index], neighbour = list[index + direction]
    if (direction < 0 && item.side === "below" && neighbour?.side !== "below") item.side = "above"
    else if (direction > 0 && item.side === "above" && neighbour?.side !== "above") item.side = "below"
    else if (!neighbour) return null
    else [list[index], list[index + direction]] = [neighbour, item]
    const next = apply(), moved = buildLaneLayout(steps, next, options).lanes.find(entry => entry.branch.id === branchId)
    if (moved && (moved.side !== lane.side || moved.y !== lane.y)) return next
  }
  return null
}

/** True when some lane has a hand-set position. */
export const hasLaneOrder = (graph: WorkflowMilestoneGraph) => graph.teamBranches.some(branch => branch.side !== undefined || branch.order !== undefined)

/** Drop every hand-set lane position so the layout arranges lanes automatically again. */
export function clearLaneOrder(graph: WorkflowMilestoneGraph): WorkflowMilestoneGraph {
  return { ...graph, teamBranches: graph.teamBranches.map(({ side: _side, order: _order, ...branch }) => branch) }
}

export interface DeadlineLaneCell {
  id: string; teamId: string; groupId: string; x: number; y: number; width: number; height: number
  points: { step: StepTemplate; x: number; y: number }[]
}
export interface DeadlineLane {
  team: ViewRow; y: number; height: number; track: string; tasksTrack: string; cells: DeadlineLaneCell[]
}
export interface DeadlineLaneLayout {
  width: number; height: number; mainY: number
  stations: { id: string; title: string; x: number; y: number; eventDay: boolean }[]
  lanes: DeadlineLane[]
}

const DEADLINE_TEAM_WIDTH = 168, DEADLINE_COLUMN_MIN = 172, DEADLINE_ROW_MIN = 92
const DEADLINE_TRACK_GAP = 8, DEADLINE_TASK_HEIGHT = 60, DEADLINE_CELL_PAD = 12

/**
 * One lane per team, regardless of how many legacy paths it has. Cell order is the authored task order. A quiet guide crosses
 * the whole lane independently of task dates, order or dependencies.
 */
export function buildDeadlineLaneLayout(steps: StepTemplate[], graph: WorkflowMilestoneGraph, options: {
  teams: readonly ViewTeam[]
  stepTeams: Record<string, string>
  filter: readonly string[]
  order?: readonly string[]
  availableWidth?: number
}): DeadlineLaneLayout {
  const snapshot = { steps, stepTeams: options.stepTeams, milestoneGraph: graph }
  const columns = viewColumns(graph)
  const columnWidth = Math.max(DEADLINE_COLUMN_MIN, Math.floor(((options.availableWidth ?? 0) - DEADLINE_TEAM_WIDTH - DEADLINE_TRACK_GAP) / Math.max(1, columns.length)))
  const width = DEADLINE_TEAM_WIDTH + columns.length * columnWidth + DEADLINE_TRACK_GAP
  const mainY = 22
  const title = (offset: number) => `${Math.abs(offset)} ${Math.abs(offset) === 1 ? "day" : "days"} ${offset < 0 ? "before" : "after"}${graph.eventDays.length > 1 ? " Day 1" : ""}`
  const stations = columns.map(({ group, eventDay }, index) => ({
    id: group.id, title: eventDay || group.bindings[0].group?.anchor ? group.label : title(group.offsetDays), eventDay, x: DEADLINE_TEAM_WIDTH + columnWidth * (index + 0.5), y: mainY,
  }))
  const rows = viewRows(snapshot, options.teams, options.filter)
  const rank = (id: string) => { const index = options.order?.indexOf(id) ?? -1; return index < 0 ? Number.MAX_SAFE_INTEGER : index }
  rows.sort((a, b) => rank(a.id) - rank(b.id))
  const cells = viewCells(snapshot, options.teams, options.filter), byKey = new Map(steps.map(step => [step.key, step]))
  let y = 74
  const lanes = rows.map((team): DeadlineLane => {
    const keys = columns.map(({ group }) => cells.get(cellId(team.id, group.id)) ?? [])
    const height = Math.max(DEADLINE_ROW_MIN, ...keys.map(items => DEADLINE_CELL_PAD * 2 + DEADLINE_TASK_HEIGHT * items.length + 32))
    const ownCells = columns.map(({ group }, index): DeadlineLaneCell => {
      const x = DEADLINE_TEAM_WIDTH + index * columnWidth
      return {
        id: cellId(team.id, group.id), teamId: team.id, groupId: group.id, x, y, width: columnWidth, height,
        points: keys[index].map((key, position) => ({ step: byKey.get(key)!, x: x + 26, y: y + 30 + position * DEADLINE_TASK_HEIGHT })),
      }
    })
    const track = `M${DEADLINE_TEAM_WIDTH} ${y + 30} H${width - DEADLINE_TRACK_GAP}`
    const tasksTrack = ownCells.flatMap(cell => {
      const first = cell.points[0], last = cell.points.at(-1)
      if (!first || !last) return []
      const occupied = `M${cell.x + DEADLINE_TRACK_GAP} ${first.y} H${cell.x + cell.width - DEADLINE_TRACK_GAP}`
      return first === last ? [occupied] : [occupied, `M${first.x} ${first.y} V${last.y}`]
    }).join(" ")
    const lane = { team, y, height, track, tasksTrack, cells: ownCells }
    y += height + DEADLINE_TRACK_GAP
    return lane
  })
  return { width, mainY, stations, lanes, height: y + DEADLINE_TRACK_GAP }
}

/** The hit area is the whole team × deadline cell, including empty cells. */
export function deadlineLaneTarget(layout: DeadlineLaneLayout, x: number, y: number): DeadlineLaneCell | null {
  const lane = layout.lanes.find(row => y >= row.y && y < row.y + row.height)
  return lane?.cells.find(cell => x >= cell.x && x < cell.x + cell.width) ?? null
}
