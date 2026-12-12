import { describe, expect, it } from "vitest"
import type { Role, WorkflowTeam } from "../data/types"
import { TEAM_CHART, teamOrgChart, teamTone } from "./teamOrgChart"

const role = (id: string, reportsToId: string | null, fn: Role["fn"] = "programs"): Role => ({ id, displayName: id, fn, holderId: null, reportsToId })
const teams: WorkflowTeam[] = [{ id: "lead", name: "Club leadership" }, { id: "ops", name: "Operations" }, { id: "mkt", name: "Marketing" }, { id: "fin", name: "Finance" }]
// The demo club: president over four officers, given in an order that splits Operations.
const club = [role("pres", null, "president"), role("fin", "pres", "finance"), role("events", "pres"), role("mkt", "pres", "marketing"), role("sec", "pres", "secretary")]
const map = { pres: "lead", fin: "fin", events: "ops", mkt: "mkt", sec: "ops" }
const row = (chart: ReturnType<typeof teamOrgChart>, level: number) => chart.nodes.filter(n => n.level === level).sort((a, b) => a.x - b.x).map(n => n.id)
const port = (x: number) => x + TEAM_CHART.cardW - TEAM_CHART.connectorInset
const overlaps = (chart: ReturnType<typeof teamOrgChart>) => chart.zones.some(a => chart.zones.some(b => a !== b && a.level === b.level && a.x < b.x + b.width && b.x < a.x + a.width))

describe("Roles & teams chart layout", () => {
  it("puts roles on levels from their reporting lines", () => {
    const chart = teamOrgChart([...club, role("helper", "events")], teams, map)
    expect(chart.levels).toBe(3)
    expect(Object.fromEntries(chart.nodes.map(n => [n.id, n.level]))).toEqual({ pres: 0, fin: 1, events: 1, mkt: 1, sec: 1, helper: 2 })
    const branches = chart.lines.filter(line => line.kind === "branch")
    expect(branches.map(line => `${line.from}>${line.targets[0]}`).sort()).toEqual(["events>helper", "pres>events", "pres>fin", "pres>mkt", "pres>sec"])
    for (const line of branches) {
      const to = chart.nodes.find(node => node.id === line.targets[0])!
      expect(line.d).toMatch(new RegExp(`^M${port(to.x)} [0-9.]+ V${to.y}$`))
    }
    const trunk = chart.lines.filter(line => line.kind === "trunk" && line.from === "pres")
    const president = chart.nodes.find(node => node.id === "pres")!
    expect(trunk).toHaveLength(1)
    expect(trunk[0].d.startsWith(`M${port(president.x)} ${president.y + president.height} V`)).toBe(true)
    expect(trunk[0].targets).toEqual(["events", "sec", "mkt", "fin"])
    const junctions = chart.lines.filter(line => line.kind === "bus" && line.from === "pres").map(line => line.d.match(/^M([\d.]+) [\d.]+ H([\d.]+)$/)!.slice(1).map(Number))
    expect(junctions.slice(0, -1).map(([, right]) => right)).toEqual(junctions.slice(1).map(([left]) => left))
    // Every card is inside the canvas.
    expect(chart.nodes.every(n => n.x >= 0 && n.x + TEAM_CHART.cardW <= chart.width && n.y + n.height <= chart.height)).toBe(true)
  })

  it("orders siblings so a team's roles stand together, in team order, with no team last", () => {
    const chart = teamOrgChart([...club, role("extra", "pres")], teams, map)
    expect(row(chart, 1)).toEqual(["events", "sec", "mkt", "fin", "extra"])
  })

  it("draws one zone per run of neighbouring roles of a team, without step counts", () => {
    const chart = teamOrgChart(club, teams, map)
    expect(chart.zones.map(z => [z.teamId, z.roleIds, z.name])).toEqual([
      ["lead", ["pres"], "Club leadership"],
      ["ops", ["events", "sec"], "Operations"],
      ["mkt", ["mkt"], "Marketing"],
      ["fin", ["fin"], "Finance"],
    ])
    expect(chart.zones.map(z => z.tone)).toEqual([0, 1, 2, 3])
    for (const z of chart.zones) for (const id of z.roleIds) {
      const n = chart.nodes.find(node => node.id === id)!
      expect(n.x).toBeGreaterThanOrEqual(z.x); expect(n.x + TEAM_CHART.cardW).toBeLessThanOrEqual(z.x + z.width)
      expect(n.y).toBeGreaterThan(z.y); expect(n.y + n.height).toBeLessThanOrEqual(z.y + z.height)
    }
    expect(overlaps(chart)).toBe(false)
  })

  it("gives a team on two levels two zones in the same colour, and keeps zones apart", () => {
    const chart = teamOrgChart([...club, role("helper", "mkt"), role("writer", "mkt")], teams, { ...map, helper: "mkt", writer: "ops" })
    const mkt = chart.zones.filter(z => z.teamId === "mkt")
    expect(mkt.map(z => z.level)).toEqual([1, 2])
    expect(new Set(mkt.map(z => z.tone)).size).toBe(1)
    // Under Marketing lead the Operations role comes first (team order).
    expect(row(chart, 2)).toEqual(["writer", "helper"])
    expect(overlaps(chart)).toBe(false)
  })

  it("puts advisors in a separate group from roles without teams", () => {
    const chart = teamOrgChart([...club, role("new", "pres"), role("ghost", "pres"), role("adv", null, "advisor")], teams, { ...map, ghost: "deleted-team", adv: "ops" })
    const none = chart.zones.filter(z => z.teamId === null)
    expect(none.map(z => [z.level, z.roleIds, z.name, z.advisor, z.tone])).toEqual([[0, ["adv"], "Advisors", true, null], [1, ["new", "ghost"], "Not in a team", false, null]])
    // The advisor stands beside the president with a dashed line.
    const advisory = chart.lines.find(e => e.kind === "advisory")!
    expect([advisory.from, advisory.targets]).toEqual(["pres", ["adv"]])
    expect(advisory.d).toMatch(/^M[\d.]+ [\d.]+ H[\d.]+$/)
    expect(overlaps(chart)).toBe(false)
  })

  it("widens the zone for a long team name and aligns cards to the tallest one per row", () => {
    const wide = [...club.map(r => r.id === "fin" ? { ...r, displayName: "An unusually long treasurer title that takes multiple lines", holderId: "officer" } : r), role("helper", "fin")]
    const chart = teamOrgChart(wide, teams.map(t => t.id === "fin" ? { ...t, name: "A much longer finance and accounting team label" } : t), map, [{ id: "officer", name: "A very long fictional officer name that follows the longest treasurer role title" }])
    const finance = chart.zones.find(z => z.teamId === "fin")!
    expect(finance.name).toBe("A much longer finance and accounting team label")
    expect(finance.width).toBeGreaterThan(TEAM_CHART.cardW + 2 * TEAM_CHART.pad)
    const fin = chart.nodes.find(node => node.id === "fin")!
    expect(finance.x + TEAM_CHART.pillInset + finance.labelWidth!).toBeLessThan(port(fin.x))
    const officers = chart.nodes.filter(n => n.level === 1)
    expect(officers.every(n => n.height === TEAM_CHART.cardH + 2 * TEAM_CHART.titleLine + TEAM_CHART.officerLine)).toBe(true)
    const helper = chart.nodes.find(n => n.id === "helper")!
    expect(helper.y).toBeGreaterThan(officers[0].y + officers[0].height)
    expect(overlaps(chart)).toBe(false)
  })

  it("keeps siblings contiguous before grouping by team and uses a solid branch for an advisor with a manager", () => {
    const roles = [...club, role("ops-report", "mkt"), role("finance-report", "mkt"), role("other-finance-report", "fin"), role("advisor-report", "fin", "advisor"), role("advisor-beside", null, "advisor"), role("advisor-second", null, "advisor")]
    const chart = teamOrgChart(roles, teams, { ...map, "ops-report": "ops", "finance-report": "fin", "other-finance-report": "fin" })
    expect(row(chart, 2)).toEqual(["ops-report", "finance-report", "other-finance-report", "advisor-report"])
    expect(chart.zones.filter(zone => zone.teamId === "fin" && zone.level === 2).map(zone => zone.roleIds)).toEqual([["finance-report"], ["other-finance-report"]])
    expect(chart.lines.find(line => line.targets.includes("advisor-report") && line.kind === "branch")?.from).toBe("fin")
    expect(chart.lines.filter(line => line.kind === "advisory").map(line => line.targets[0])).toEqual(["advisor-beside", "advisor-second"])
    expect(overlaps(chart)).toBe(false)
  })

  it("survives loops in the reporting lines", () => {
    const chart = teamOrgChart([role("a", "b"), role("b", "a")], teams, {})
    expect(chart.nodes.map(n => n.id).sort()).toEqual(["a", "b"])
  })

  it("colours a team with its chosen tone, else by its position (DECISIONS §4: teams can be recoloured)", () => {
    const list = [{ id: "a", name: "A" }, { id: "b", name: "B", tone: 5 }, { id: "c", name: "C", tone: 9 }, { id: "d", name: "D" }, { id: "e", name: "E" }, { id: "f", name: "F" }, { id: "g", name: "G" }]
    expect(list.map(t => teamTone(list, t.id))).toEqual([0, 5, 2, 3, 4, 5, 0])
    expect(teamTone(list, "missing")).toBeNull()
    expect(teamTone(list, null)).toBeNull()
    const chart = teamOrgChart(club, teams.map(t => t.id === "fin" ? { ...t, tone: 4 } : t), map)
    expect(chart.zones.find(z => z.teamId === "fin")!.tone).toBe(4)
    expect(chart.nodes.find(n => n.teamId === "fin")!.tone).toBe(4)
  })
})
