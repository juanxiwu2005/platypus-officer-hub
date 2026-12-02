import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react"
import type { Person, Role, WorkflowTeam } from "../../../data/types"
import { TEAM_TONES } from "../../../engine/teamOrgChart"
import { onboardingCopy } from "../../copy"
import { chartLayout } from "./chart"
import { groupOf } from "./groups"

const c = onboardingCopy.founder.team
const CARD_H = 52, PITCH = 82, MIN_UNIT = 116, MAX_CARD = 150

export interface SetupChartProps {
  roles: Role[]; people: Person[]; teams: readonly WorkflowTeam[]; roleTeams: Readonly<Record<string, string>>
  /** With onSelect the cards are buttons and the chart is the editor; without, it is a picture (the Ready screen). */
  selected?: string | null; onSelect?: (roleId: string) => void
}

/**
 * The setup organization chart (ob-7, Juanxi chose "click the organization chart", 2026-12-02). Each role is a card in its work group's
 * Settings colour, joined to its boss by an elbow line. Cards keep their element when the tree changes, so a card glides to its new place
 * (transform only), and a new card pops in; on first show the cards arrive one after another. The chart scrolls sideways when it is wider
 * than its box, as the Settings chart does. A seat without a name says so plainly ("No name yet").
 */
export function SetupChart({ roles, people, teams, roleTeams, selected = null, onSelect }: SetupChartProps) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(640)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    setWidth(el.clientWidth || 640)
    if (typeof ResizeObserver === "undefined") return
    const watch = new ResizeObserver(() => setWidth(el.clientWidth || 640))
    watch.observe(el)
    return () => watch.disconnect()
  }, [])
  // The first cards arrive one after another; once they have, a card added later pops in at once.
  const [settled, setSettled] = useState(false)
  useEffect(() => { const t = window.setTimeout(() => setSettled(true), 1400); return () => window.clearTimeout(t) }, [])
  const layout = useMemo(() => chartLayout(roles), [roles])
  const full = Math.max(width, layout.leaves * MIN_UNIT), unit = full / layout.leaves, cardW = Math.min(MAX_CARD, unit - 10)
  const height = (layout.depth - 1) * PITCH + CARD_H + 12
  const at = new Map(layout.nodes.map(n => [n.id, { x: n.x * unit + unit / 2 - cardW / 2, y: n.depth * PITCH + 6 }]))
  const order = new Map(layout.nodes.slice().sort((a, b) => a.depth - b.depth || a.x - b.x).map((n, i) => [n.id, i]))
  // When the chart is wider than its box (a phone), it opens with the top role in the middle, until the president scrolls it themselves.
  const touched = useRef(false)
  const topId = layout.nodes.find(n => n.depth === 0)?.id
  const topCentre = topId ? at.get(topId)!.x + cardW / 2 : 0
  useLayoutEffect(() => {
    const el = box.current
    if (!el || touched.current || el.scrollWidth <= el.clientWidth) return
    el.scrollLeft = Math.max(0, topCentre - el.clientWidth / 2)
  }, [topCentre, full])
  const touch = () => { touched.current = true }
  const tone = (role: Role) => { const i = teams.findIndex(t => t.id === groupOf(teams, roleTeams, role)); return i < 0 ? "none" : String(i % TEAM_TONES) }
  const nameOf = (role: Role) => people.find(p => p.id === role.holderId)?.name.trim() ?? ""
  const lines = roles.flatMap(r => {
    const a = r.reportsToId ? at.get(r.reportsToId) : undefined, b = at.get(r.id)
    if (!a || !b || r.reportsToId === r.id) return []
    const px = a.x + cardW / 2, py = a.y + CARD_H, cx = b.x + cardW / 2, mid = py + (PITCH - CARD_H) / 2
    return [<path key={r.id} d={`M${px} ${py}V${mid}H${cx}V${b.y}`} />]
  })
  return <div ref={box} className={`ob7-chart${settled ? " is-settled" : ""}`} role="group" aria-label={c.chart} tabIndex={onSelect ? undefined : 0} onPointerDown={touch} onWheel={touch} onTouchStart={touch}>
    <div className="ob7-chart-in" style={{ width: full, height }}>
      <svg className="ob7-lines" width={full} height={height} aria-hidden="true">{lines}</svg>
      {roles.map(r => {
        const p = at.get(r.id)
        if (!p) return null
        const name = nameOf(r), president = r.fn === "president"
        const who = name ? (president ? `${name} · ${c.youTag}` : name) : c.noName
        const cls = `ob7-card wfx-tone-${tone(r)}${name ? "" : " is-open"}${selected === r.id ? " is-selected" : ""}`
        // The space keeps the visible text ("Treasurer Maya Chen") as the button's accessible name (WCAG 2.5.3), as in the Settings chart.
        const face = <span className="ob7-card-face"><b>{r.displayName.trim() || c.newRole}</b>{" "}<span>{who}</span></span>
        return onSelect
          ? <button key={r.id} type="button" className={cls} style={{ "--ob7-x": `${p.x}px`, "--ob7-y": `${p.y}px`, "--ob7-i": order.get(r.id) ?? 0, width: cardW } as CSSProperties} data-testid={`setup-card-${r.id}`} aria-pressed={selected === r.id} onClick={() => onSelect(r.id)}>{face}</button>
          : <div key={r.id} className={cls} style={{ "--ob7-x": `${p.x}px`, "--ob7-y": `${p.y}px`, "--ob7-i": order.get(r.id) ?? 0, width: cardW } as CSSProperties}>{face}</div>
      })}
    </div>
  </div>
}
