import type { Role } from "../../../data/types"

/**
 * Where each role sits in the setup organization chart: a tidy tree, leaves side by side in role order and each parent centred over its
 * children. `x` is in leaf units (0 is the first leaf's centre), `depth` in rows. A reporting loop or a missing boss puts a role at the top
 * instead of hiding it. Pure, so the layout can be tested without a page.
 */
export interface ChartNode { id: string; depth: number; x: number }
export interface ChartLayout { nodes: ChartNode[]; leaves: number; depth: number }

export function chartLayout(roles: readonly Role[]): ChartLayout {
  const ids = new Set(roles.map(r => r.id))
  const kids = new Map<string, Role[]>()
  for (const r of roles) {
    const boss = r.reportsToId && ids.has(r.reportsToId) && r.reportsToId !== r.id ? r.reportsToId : ""
    kids.set(boss, [...(kids.get(boss) ?? []), r])
  }
  const nodes: ChartNode[] = [], placed = new Set<string>()
  let leaf = 0
  const walk = (r: Role, depth: number): ChartNode => {
    placed.add(r.id)
    const below = (kids.get(r.id) ?? []).filter(k => !placed.has(k.id)).map(k => walk(k, depth + 1))
    const node = { id: r.id, depth, x: below.length ? (below[0].x + below[below.length - 1].x) / 2 : leaf++ }
    nodes.push(node)
    return node
  }
  for (const r of kids.get("") ?? []) if (!placed.has(r.id)) walk(r, 0)
  for (const r of roles) if (!placed.has(r.id)) walk(r, 0)
  return { nodes, leaves: Math.max(1, leaf), depth: Math.max(1, ...nodes.map(n => n.depth + 1)) }
}

/** Reading order on the chart (row by row, left to right): "Next role" walks it and comes back to the top after the last role. */
export function nextRoleId(roles: readonly Role[], id: string): string | null {
  const order = chartLayout(roles).nodes.slice().sort((a, b) => a.depth - b.depth || a.x - b.x).map(n => n.id)
  if (!order.length) return null
  const i = order.indexOf(id)
  return order[(i + 1) % order.length]
}
