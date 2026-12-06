import type { Person, Role, WorkflowTeam } from "../data/types"
import { reportingStructure } from "./orgChart"

/**
 * Settings → Roles & teams (concept C): the organization chart with the organization's teams drawn as coloured areas
 * around their roles. Pure layout, in CSS pixels. Reporting lines are the same as `orgChart.ts` (levels from "reports to", a boss
 * centred over the roles that report to them, advisors who report to nobody beside the president, loops shown at the top).
 *
 * - Siblings are ordered so roles of the same team stand next to each other: team order is the order of `workflowTeams`, roles
 *   without a team last; otherwise the roles keep their order.
 * - A zone wraps each run of neighbouring roles on one level that share a team. A team on two levels gets two zones (same tone).
 *   Roles without a team and advisors have separate dashed zones.
 * - Team labels end before the first connector. The zone background is below the connectors and cards.
 * Officer names affect card heights. The layout otherwise uses only roles, their teams, and reporting lines.
 */
export const TEAM_CHART = {
  cardW: 168, cardH: 52,
  titleLine: 18, officerLine: 16, badgeLine: 16, titleMaxLines: 3, officerMaxLines: 2,
  cardTextInset: 16,
  /** The team menu button at the right end of a card (the 32px target of AGENTS.md §6). */
  menuW: 32,
  /** Space inside a zone: above the label pill, the pill itself and the gap under it, then around the cards. */
  head: 60, pad: 8,
  /** Between two cards of one zone, between two zones, and between two levels (where the lines run). */
  gapIn: 8, gapZone: 10, gapY: 34,
  /** Width of a pill: per character at --fs-sm semibold (measured ≈ 6.0–6.4px), plus its padding and colour dot. Long names wrap. */
  pillChar: 6.4, pillExtra: 28, pillInset: 8,
  connectorInset: 28, connectorClearance: 8,
} as const
export const TEAM_TONES = 6

/**
 * A team's colour (`wfx-tone-N`): the colour chosen for it in People & teams, else its position in the list (% TEAM_TONES), the way
 * every team was coloured before colours could be chosen. Null for no team or a team that is not in the list.
 */
export function teamTone(teams: readonly { id: string; tone?: number }[], teamId: string | null | undefined): number | null {
  const index = teamId ? teams.findIndex(team => team.id === teamId) : -1
  if (index < 0) return null
  const tone = teams[index].tone
  return typeof tone === "number" && Number.isInteger(tone) && tone >= 0 && tone < TEAM_TONES ? tone : index % TEAM_TONES
}
export const NOT_IN_TEAM = "Not in a team"
export const ADVISOR_GROUP = "Advisors"

export interface TeamChartNode { id: string; title: string; holderId: string | null; level: number; x: number; y: number; height: number; teamId: string | null; tone: number | null; advisor: boolean }
export interface TeamChartZone { key: string; teamId: string | null; name: string; advisor: boolean; tone: number | null; level: number; x: number; y: number; width: number; height: number; roleIds: string[]; labelWidth?: number }
/** One SVG segment, with the roles whose incoming connection uses that segment. */
export interface TeamChartLine { from: string; targets: string[]; kind: "trunk" | "bus" | "branch" | "advisory"; d: string }
export interface TeamChart { nodes: TeamChartNode[]; zones: TeamChartZone[]; lines: TeamChartLine[]; width: number; height: number; levels: number }

/** Estimate wrapped text in the chart's compact type sizes, including wide glyphs and long single words. */
function linesOf(text: string, width: number, average: number, max: number) {
  let lines = 1, used = 0
  for (const word of text.trim().split(/\s+/u)) {
    const wordWidth = [...word].reduce((n, char) => n + (/[\u3000-\uffff]|[^\u0000-\uffff]/u.test(char) ? 2 * average : /[MWmw@]/.test(char) ? 1.5 * average : average), 0)
    if (used && used + average + wordWidth > width) { lines++; used = 0 }
    const wrapped = Math.max(0, Math.ceil(wordWidth / width) - 1)
    lines += wrapped
    used += wordWidth - wrapped * width + (used ? average : 0)
    if (lines >= max) return max
  }
  return lines
}

export function teamOrgChart(roles: Role[], teams: readonly WorkflowTeam[], roleTeams: Readonly<Record<string, string>>, people: readonly Pick<Person, "id" | "name">[] = [], cardSizes?: ReadonlyMap<string, number>): TeamChart {
  const C = TEAM_CHART
  const teamIndex = new Map(teams.map((team, i) => [team.id, i]))
  const teamOf = (r: Role): string | null => { if (r.fn === "advisor") return null; const id = roleTeams[r.id]; return id && teamIndex.has(id) ? id : null }
  const rank = (r: Role) => { const id = teamOf(r); return id ? teamIndex.get(id)! : teams.length + Number(r.fn === "advisor") }
  const byTeam = (list: Role[]) => list.map((r, i) => ({ r, i })).sort((a, b) => rank(a.r) - rank(b.r) || a.i - b.i).map(x => x.r)
  const { president, beside, kids, roots } = reportingStructure(roles)

  // 1. Levels and, per level, the left-to-right order (depth first, siblings grouped by team).
  const level = new Map<string, number>(), below = new Map<string, Role[]>(), parentOf = new Map<string, string>(), rows: Role[][] = [], tops: Role[] = []
  const visit = (r: Role, l: number, path: Set<string>) => {
    level.set(r.id, l); (rows[l] ??= []).push(r)
    const mine = byTeam((kids.get(r.id) ?? []).filter(k => !path.has(k.id) && !level.has(k.id)))
    below.set(r.id, mine)
    for (const k of mine) if (!level.has(k.id)) {
      parentOf.set(k.id, r.id)
      visit(k, l + 1, new Set([...path, r.id]))
    }
  }
  const top = (r: Role) => { if (!level.has(r.id)) { tops.push(r); visit(r, 0, new Set()) } }
  const officerRoots = byTeam(roots.filter(r => r.fn !== "advisor"))
  for (const r of officerRoots) { top(r); if (r.id === president?.id) beside.forEach(top) }
  roots.filter(r => r.fn === "advisor").forEach(top)
  beside.forEach(top)
  // Anything left is part of a loop in the links; show it at the top so nothing disappears.
  roles.forEach(top)

  // 2. Runs: neighbours on a level with the same team. A run's zone is at least as wide as its label, so the label can be read.
  interface Run { teamId: string | null; advisor: boolean; level: number; members: Role[]; side: number }
  const runs: Run[] = [], runOf = new Map<string, Run>()
  rows.forEach((row, l) => {
    for (const r of row) {
      const last = runs[runs.length - 1], teamId = teamOf(r), advisor = r.fn === "advisor"
      const run = last && last.level === l && last.teamId === teamId && last.advisor === advisor
        && parentOf.get(last.members[0].id) === parentOf.get(r.id) ? last : (runs.push({ teamId, advisor, level: l, members: [], side: 0 }), runs[runs.length - 1])
      run.members.push(r); runOf.set(r.id, run)
    }
  })
  const nameOf = (run: Run) => run.advisor ? ADVISOR_GROUP : run.teamId ? teams[teamIndex.get(run.teamId)!].name : NOT_IN_TEAM
  const maxZone = 2 * C.cardW + C.gapIn + 2 * C.pad
  const minZone = (run: Run) => Math.min(maxZone, nameOf(run).length * C.pillChar + C.pillExtra + 2 * C.pillInset)
  for (const run of runs) {
    const cards = run.members.length * C.cardW + (run.members.length - 1) * C.gapIn
    // Reserved on each side of the run's outer cards. If the run spreads out later, the zone only needs less.
    run.side = C.pad + Math.max(0, (minZone(run) - cards - 2 * C.pad) / 2)
  }
  const first = (r: Role) => runOf.get(r.id)!.members[0] === r
  const lastIn = (r: Role) => { const m = runOf.get(r.id)!.members; return m[m.length - 1] === r }
  const gap = (a: Role, b: Role) => runOf.get(a.id) === runOf.get(b.id) ? C.gapIn : (lastIn(a) ? runOf.get(a.id)!.side : C.pad) + C.gapZone + (first(b) ? runOf.get(b.id)!.side : C.pad)

  // 3. Positions: depth first, each role as far left as its level allows, a boss centred over its reports (moving them right if needed).
  const x = new Map<string, number>(), lastAt: (Role | undefined)[] = []
  const subtree = (r: Role): Role[] => [r, ...(below.get(r.id) ?? []).flatMap(subtree)]
  const place = (r: Role) => {
    const l = level.get(r.id)!, mine = below.get(r.id) ?? []
    mine.forEach(place)
    const prev = lastAt[l]
    const min = prev ? x.get(prev.id)! + C.cardW + gap(prev, r) : runOf.get(r.id)!.side
    let at = min
    if (mine.length) {
      const want = (x.get(mine[0].id)! + x.get(mine[mine.length - 1].id)!) / 2
      if (want >= min) at = want
      else for (const k of mine.flatMap(subtree)) x.set(k.id, x.get(k.id)! + (min - want))
    }
    x.set(r.id, at); lastAt[l] = r
  }
  tops.forEach(place)

  // 4. Zones, nodes and lines.
  const names = new Map(people.map(p => [p.id, p.name]))
  const leadRoles = new Set(teams.map(t => t.leadRoleId))
  const textWidth = C.cardW - C.menuW - C.cardTextInset
  const cardHeight = (r: Role) => {
    const measured = cardSizes?.get(r.id)
    if (measured !== undefined) return measured
    const title = linesOf(r.displayName || "Untitled role", textWidth, C.pillChar + 0.6, C.titleMaxLines)
    const name = (r.holderId && names.get(r.holderId)?.trim()) || "Open position"
    const officer = linesOf(name, textWidth, C.pillChar, C.officerMaxLines)
    const badges = Number(leadRoles.has(r.id)) + Number(r.fn === "vice_president")
    return C.cardH + (title - 1) * C.titleLine + (officer - 1) * C.officerLine + badges * C.badgeLine
  }
  const cardHeights = rows.map(row => Math.max(C.cardH, ...row.map(cardHeight)))
  const rowHeights = cardHeights.map(height => C.head + height + C.pad)
  const rowTops = rowHeights.reduce<number[]>((tops, height, i) => [...tops, tops[i] + height + C.gapY], [0])
  const zones: TeamChartZone[] = runs.map((run, i) => {
    const x0 = x.get(run.members[0].id)!, x1 = x.get(run.members[run.members.length - 1].id)! + C.cardW
    const width = Math.max(x1 - x0 + 2 * C.pad, minZone(run))
    const left = (x0 + x1) / 2 - width / 2
    const labelWidth = run.level > 0 ? x0 + C.cardW - C.connectorInset - C.connectorClearance - left - C.pillInset : undefined
    return { key: `${run.level}-${i}`, teamId: run.teamId, name: nameOf(run), advisor: run.advisor, tone: teamTone(teams, run.teamId), level: run.level, x: left, y: rowTops[run.level], width, height: rowHeights[run.level], roleIds: run.members.map(r => r.id), labelWidth }
  })
  const shift = -Math.min(0, ...zones.map(z => z.x))
  for (const z of zones) z.x += shift
  const nodes: TeamChartNode[] = roles.filter(r => level.has(r.id)).map(r => {
    const teamId = teamOf(r)
    const row = level.get(r.id)!
    return { id: r.id, title: r.displayName, holderId: r.holderId, level: row, x: x.get(r.id)! + shift, y: rowTops[row] + C.head, height: cardHeights[row], teamId, tone: teamTone(teams, teamId), advisor: r.fn === "advisor" }
  })
  const at = new Map(nodes.map(n => [n.id, n]))
  const lines: TeamChartLine[] = []
  const connector = (node: TeamChartNode) => node.x + C.cardW - C.connectorInset
  for (const [boss, list] of below) {
    if (!list.length) continue
    const parent = at.get(boss)!
    const children = list.map(role => at.get(role.id)!)
    const x1 = connector(parent), mid = rowTops[parent.level] + rowHeights[parent.level] + C.gapY / 2
    const stops = [...new Set([x1, ...children.map(connector)])].sort((a, b) => a - b)
    lines.push({ from: boss, targets: list.map(role => role.id), kind: "trunk", d: `M${x1} ${parent.y + parent.height} V${mid}` })
    // Every interval of the shared line is drawn once. Its targets keep the selected child's route continuous.
    for (let i = 1; i < stops.length; i++) {
      const left = stops[i - 1], right = stops[i]
      const targets = children.filter(child => right <= x1 ? connector(child) <= left : connector(child) >= right).map(child => child.id)
      lines.push({ from: boss, targets, kind: "bus", d: `M${left} ${mid} H${right}` })
    }
    for (const child of children) {
      const x2 = connector(child)
      lines.push({ from: boss, targets: [child.id], kind: "branch", d: `M${x2} ${mid} V${child.y}` })
    }
  }
  const pres = president ? at.get(president.id) : undefined
  if (pres) {
    const advisors = beside.map(role => at.get(role.id)!).filter(node => node.level === pres.level).sort((a, b) => a.x - b.x)
    let previous = pres
    for (const advisor of advisors) {
      const y = pres.y + pres.height / 2
      lines.push({ from: pres.id, targets: [advisor.id], kind: "advisory", d: `M${previous.x + C.cardW} ${y} H${advisor.x}` })
      previous = advisor
    }
  }
  const levels = rows.length
  return { nodes, zones, lines, width: Math.max(0, ...zones.map(z => z.x + z.width)), height: levels ? rowTops[levels] - C.gapY : 0, levels }
}
