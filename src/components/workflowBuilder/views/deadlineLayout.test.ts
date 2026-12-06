import { describe, expect, it } from "vitest"
import { addDeadlineGroup, deadlineGroupOf } from "../../../engine/deadlineGroups"
import { workflowMilestoneGraphError } from "../../../engine/workflowMilestones"
import { adaptiveWorkflowFixture, FIXTURE_TEAMS } from "../../../test/fixtures/adaptiveWorkflowFixture"
import { cellId, milestoneSections, moveTasksToCell, reorderTaskInCell, NO_TEAM_ID, viewCells, viewColumns, viewRows } from "./deadlineLayout"

const teams = FIXTURE_TEAMS
const labels = (columns: { label: string }[]) => columns.map(column => column.label)

describe("deadline view layout", () => {
  it("uses a valid fictional fixture of 40 to 50 tasks", () => {
    const snapshot = adaptiveWorkflowFixture()
    expect(snapshot.steps.length).toBeGreaterThanOrEqual(40)
    expect(snapshot.steps.length).toBeLessThanOrEqual(50)
    expect(workflowMilestoneGraphError(snapshot.milestoneGraph, snapshot.steps, new Set(teams.map(team => team.id)))).toBeNull()
  })

  it("shows every chronological group, including empty ones and groups after Event day", () => {
    const snapshot = adaptiveWorkflowFixture(), graph = snapshot.milestoneGraph!
    expect(labels(viewColumns(graph))).toEqual(["T−60", "T−45", "T−30", "T−14", "T−7", "Event day", "T+7"])
    expect(labels(viewColumns(addDeadlineGroup(graph, -3, "group-new").graph))).toContain("T−3")
  })

  it("builds team × group cells with the filter, and a muted row only when a task has no known team", () => {
    const snapshot = adaptiveWorkflowFixture()
    const cells = viewCells(snapshot, teams, [])
    expect(cells.get(cellId("team-ops", "group-60"))).toHaveLength(11)
    expect(cells.get(cellId("team-ops", "group-30"))).toContain("ops-reservation")
    const selected = ["team-marketing", "team-finance"]
    expect(viewRows(snapshot, teams, selected).map(row => row.id)).toEqual(["team-finance", "team-marketing"])
    const shown = new Set([...viewCells(snapshot, teams, selected).keys()].map(id => id.split("\u0000")[0]))
    expect(shown).toEqual(new Set(selected))
    expect(viewRows(snapshot, teams, []).map(row => row.tone)).toEqual(["0", "1", "2", "3"])
    const orphan = { ...snapshot, stepTeams: { ...snapshot.stepTeams, "adm-archive": "gone" } }
    expect(viewRows(orphan, teams, []).at(-1)).toEqual({ id: NO_TEAM_ID, name: "No team", tone: "none" })
    expect(viewCells(orphan, teams, []).get(cellId(NO_TEAM_ID, "group-plus-7"))).toEqual(["adm-archive"])
  })

  it("Milestone lists every group but only teams with tasks", () => {
    const sections = milestoneSections(adaptiveWorkflowFixture(), teams, [])
    const byLabel = Object.fromEntries(sections.map(section => [section.column.label, section.blocks.map(block => block.row.name)]))
    expect(byLabel["T−60"]).toEqual(["Operations", "Finance"])
    expect(byLabel["T−45"]).toEqual([])
    expect(byLabel["T−14"]).toEqual(["Operations", "Finance", "Marketing"])
    expect(byLabel["T+7"]).toEqual(["Administration"])
  })

  it("keeps display ranks out of dates, teams, prerequisites and neighboring cells", () => {
    const snapshot = adaptiveWorkflowFixture(), cell = cellId("team-ops", "group-60")
    const keys = viewCells(snapshot, teams, []).get(cell)!
    const next = reorderTaskInCell(snapshot, keys[1], keys[0], true)
    expect(viewCells(next, teams, []).get(cell)).toEqual([keys[1], keys[0], ...keys.slice(2)])
    expect(next.steps).toBe(snapshot.steps)
    expect(next.stepTeams).toBe(snapshot.stepTeams)
    expect(next.milestoneGraph?.taskAnchors).toBe(snapshot.milestoneGraph?.taskAnchors)
    expect(next.milestoneGraph?.teamBranches).toBe(snapshot.milestoneGraph?.teamBranches)
    expect(reorderTaskInCell(next, keys[1], keys[0], true)).toBe(next)
    expect(reorderTaskInCell(next, keys[1], "ops-reservation", true)).toBe(next)
  })

  it("moves one task to another team and group as one snapshot, warning when it is later", () => {
    const snapshot = adaptiveWorkflowFixture()
    const later = moveTasksToCell(snapshot, ["ops-venue"], "team-finance", "group-30")
    expect(later.error).toBeNull()
    expect(later.warning).toBe("Shortlist venues is now due at T−30: 30 days less.")
    expect(later.snapshot.stepTeams["ops-venue"]).toBe("team-finance")
    expect(later.snapshot.steps.map(step => step.dependsOn)).toEqual(snapshot.steps.map(step => step.dependsOn))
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
    const cluster = viewCells(snapshot, teams, []).get(cellId("team-ops", "group-30"))!
    const moved = moveTasksToCell(snapshot, cluster, "team-ops", "group-14")
    expect(moved.error).toBeNull()
    expect(moved.warning).toBe("5 tasks are now due later, at T−14. 1 school deadline stayed on the rule date.")
    const after = viewCells(moved.snapshot, teams, [])
    expect(after.get(cellId("team-ops", "group-30"))).toEqual(["ops-reservation"])
    expect(after.get(cellId("team-ops", "group-14"))).toHaveLength(7)
  })
})
