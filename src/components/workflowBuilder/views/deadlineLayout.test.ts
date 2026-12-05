import { describe, expect, it } from "vitest"
import { addDeadlineGroup, deadlineGroupOf } from "../../../engine/deadlineGroups"
import { workflowMilestoneGraphError } from "../../../engine/workflowMilestones"
import { adaptiveWorkflowFixture, FIXTURE_TEAMS } from "../../../test/fixtures/adaptiveWorkflowFixture"
import { cellId, compactStations, milestoneSections, moveTasksToCell, NO_TEAM_ID, relatedKeys, relationOf, viewCells, viewColumns, viewRows, visibleCellKeys } from "./deadlineLayout"

const teams = FIXTURE_TEAMS
const labels = (columns: { label: string }[]) => columns.map(column => column.label)

describe("deadline view layout", () => {
  it("uses a valid fictional fixture of 40 to 50 tasks", () => {
    const snapshot = adaptiveWorkflowFixture()
    expect(snapshot.steps.length).toBeGreaterThanOrEqual(40)
    expect(snapshot.steps.length).toBeLessThanOrEqual(50)
    expect(workflowMilestoneGraphError(snapshot.milestoneGraph, snapshot.steps, new Set(teams.map(team => team.id)))).toBeNull()
  })

  it("Compact hides empty groups but keeps the event day; Detailed and Milestone show every group", () => {
    const snapshot = adaptiveWorkflowFixture()
    expect(labels(viewColumns(snapshot, "compact", teams, null))).toEqual(["T−60", "T−30", "T−14", "T−7", "T0", "T+7"])
    expect(labels(viewColumns(snapshot, "detailed", teams, null))).toEqual(["T−60", "T−45", "T−30", "T−14", "T−7", "T0", "T+7"])
    expect(labels(viewColumns(snapshot, "milestone", teams, null))).toEqual(["T−60", "T−45", "T−30", "T−14", "T−7", "T0", "T+7"])
    // With a filter, Compact follows the visible team only.
    expect(labels(viewColumns(snapshot, "compact", teams, "team-marketing"))).toEqual(["T−14", "T−7", "T0"])
    // A group the author has just added shows at once in Detailed.
    const graph = addDeadlineGroup(snapshot.milestoneGraph!, -3, "group-new").graph
    expect(labels(viewColumns({ ...snapshot, milestoneGraph: graph }, "detailed", teams, null))).toContain("T−3")
  })

  it("builds team × group cells with the filter, and a muted row only when a task has no known team", () => {
    const snapshot = adaptiveWorkflowFixture()
    const cells = viewCells(snapshot, teams, null)
    expect(cells.get(cellId("team-ops", "group-60"))).toHaveLength(11)
    expect(cells.get(cellId("team-ops", "group-30"))).toContain("ops-reservation")
    expect([...viewCells(snapshot, teams, "team-finance").keys()].every(id => id.startsWith("team-finance"))).toBe(true)
    expect(viewRows(snapshot, teams, null).map(row => row.tone)).toEqual(["0", "1", "2", "3"])
    const orphan = { ...snapshot, stepTeams: { ...snapshot.stepTeams, "adm-archive": "gone" } }
    expect(viewRows(orphan, teams, null).at(-1)).toEqual({ id: NO_TEAM_ID, name: "No team", tone: "none" })
    expect(viewCells(orphan, teams, null).get(cellId(NO_TEAM_ID, "group-plus-7"))).toEqual(["adm-archive"])
  })

  it("shows two cards and +N more unless expanded or holding the selection", () => {
    const keys = ["a", "b", "c", "d"]
    expect(visibleCellKeys(keys, false, null)).toEqual({ shown: ["a", "b"], hidden: 2 })
    expect(visibleCellKeys(keys, true, null)).toEqual({ shown: keys, hidden: 0 })
    expect(visibleCellKeys(keys, false, "d")).toEqual({ shown: keys, hidden: 0 })
    expect(visibleCellKeys(["a", "b"], false, null)).toEqual({ shown: ["a", "b"], hidden: 0 })
  })

  it("Milestone lists every group but only teams with tasks", () => {
    const sections = milestoneSections(adaptiveWorkflowFixture(), teams, null)
    const byLabel = Object.fromEntries(sections.map(section => [section.column.label, section.blocks.map(block => block.row.name)]))
    expect(byLabel["T−60"]).toEqual(["Operations", "Finance"])
    expect(byLabel["T−45"]).toEqual([])
    expect(byLabel["T−14"]).toEqual(["Operations", "Finance", "Marketing"])
    expect(byLabel["T+7"]).toEqual(["Administration"])
  })

  it("relates the selected task to what it waits for and what it unlocks", () => {
    const snapshot = adaptiveWorkflowFixture(), related = relatedKeys(snapshot, "mkt-poster")
    expect([...related.waitsFor]).toEqual([])
    expect([...related.unlocks].sort()).toEqual(["mkt-print", "mkt-social", "ops-crew"])
    const book = relatedKeys(snapshot, "ops-book")
    expect([...book.waitsFor].sort()).toEqual(["fin-deposit", "ops-venue"])
    expect([...book.unlocks]).toEqual(["mkt-page"])
    expect(relationOf(["ops-book"], "ops-book", book, true)).toBe("selected")
    expect(relationOf(["x", "fin-deposit"], "ops-book", book, true)).toBe("waits-for")
    expect(relationOf(["mkt-page"], "ops-book", book, true)).toBe("unlocks")
    expect(relationOf(["adm-archive"], "ops-book", book, true)).toBe("dimmed")
    expect(relationOf(["adm-archive"], "ops-book", book, false)).toBeNull()
  })

  it("builds Compact stations with count, conditional and ASU flags and the team line span", () => {
    const { columns, rows } = compactStations(adaptiveWorkflowFixture(), teams, null)
    const ops = rows.find(row => row.row.id === "team-ops")!, fin = rows.find(row => row.row.id === "team-finance")!, adm = rows.find(row => row.row.id === "team-admin")!
    expect(ops.stations.map(station => station.count)).toEqual([11, 6, 2])
    expect(ops.stations.find(station => station.groupId === "group-30")!.hasAsu).toBe(true)
    expect(ops.stations[0].hasAsu).toBe(false)
    expect([ops.lineStart, ops.lineEnd]).toEqual([0, 2])
    expect(fin.stations.find(station => station.groupId === "group-7")!.allConditional).toBe(true)
    expect(fin.stations.find(station => station.groupId === "group-30")!.allConditional).toBe(false)
    expect([adm.lineStart, adm.lineEnd]).toEqual([columns.length - 1, columns.length - 1])
  })

  it("moves one task to another team and group as one snapshot, warning when it is later", () => {
    const snapshot = adaptiveWorkflowFixture()
    const later = moveTasksToCell(snapshot, ["ops-venue"], "team-finance", "group-30")
    expect(later.error).toBeNull()
    expect(later.warning).toBe("Shortlist venues is now due at T−30: 30 days less.")
    expect(later.snapshot.stepTeams["ops-venue"]).toBe("team-finance")
    expect(deadlineGroupOf(later.snapshot.milestoneGraph!, "ops-venue")!.id).toBe("group-30")
    expect(later.snapshot.milestoneGraph!.teamBranches.find(branch => branch.teamId === "team-finance")!.stepIds).toContain("ops-venue")
    expect(workflowMilestoneGraphError(later.snapshot.milestoneGraph, later.snapshot.steps)).toBeNull()
    // The original snapshot is untouched (the host can undo by restoring it).
    expect(snapshot.stepTeams["ops-venue"]).toBe("team-ops")
    const earlier = moveTasksToCell(snapshot, ["mkt-reminder"], null, "group-14")
    expect(earlier.warning).toBeNull()
    expect(earlier.snapshot.stepTeams["mkt-reminder"]).toBe("team-marketing")
    expect(moveTasksToCell(snapshot, ["ops-venue"], "team-ops", "group-60").changed).toBe(false)
  })

  it("refuses to move a school deadline alone and leaves it behind when its cluster moves", () => {
    const snapshot = adaptiveWorkflowFixture()
    expect(moveTasksToCell(snapshot, ["ops-reservation"], null, "group-14").error).toBe("School deadlines come from the rule engine.")
    const cluster = viewCells(snapshot, teams, null).get(cellId("team-ops", "group-30"))!
    const moved = moveTasksToCell(snapshot, cluster, "team-ops", "group-14")
    expect(moved.error).toBeNull()
    expect(moved.warning).toBe("5 tasks are now due later, at T−14. 1 school deadline stayed on the rule date.")
    const after = viewCells(moved.snapshot, teams, null)
    expect(after.get(cellId("team-ops", "group-30"))).toEqual(["ops-reservation"])
    expect(after.get(cellId("team-ops", "group-14"))).toHaveLength(7)
  })
})
