import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react"
import { createPortal } from "react-dom"
import type { Person, Role, WorkflowTeam } from "../../data/types"
import { NOT_IN_TEAM, TEAM_CHART, teamOrgChart, teamTone, zoneLabel } from "../../engine/teamOrgChart"
import { bossTitle, holderOf } from "../../data/roleEdits"

export type RolesSelection = { kind: "role"; id: string } | { kind: "team"; id: string }

export interface TeamOrgChartProps {
  roles: Role[]; people: Person[]; teams: readonly WorkflowTeam[]; roleTeams: Readonly<Record<string, string>>; stepCounts: Readonly<Record<string, number>>
  selected: RolesSelection | null; onSelect: (selection: RolesSelection) => void
  /** Move a role to a team ("" = no team) from the team menu on its card. Absent when the viewer cannot change teams: no menu. */
  onRoleTeam?: (roleId: string, teamId: string) => void
}

/**
 * Settings › People & teams, Chart view (DECISIONS §4): reporting lines, as in the organization chart, with each team drawn as a
 * coloured area around its roles, in the same colours as the Workflow canvas (`wfx-tone-*`, src/styles/fb-10-team-tones.css).
 * The team chips above the chart (every team, also one with no roles yet), a team's coloured area and its label open the team in
 * the side panel's Details tab; a role card opens the role. Whoever may change roles also gets a team menu on each card, which
 * moves the role to another team. The chart scrolls sideways inside its box.
 */
export function TeamOrgChart({ roles, people, teams, roleTeams, stepCounts, selected, onSelect, onRoleTeam }: TeamOrgChartProps) {
  const chart = useMemo(() => teamOrgChart(roles, teams, roleTeams, stepCounts), [roles, teams, roleTeams, stepCounts])
  const C = TEAM_CHART
  const officer = (role: Role) => holderOf(people, role)?.name.trim() || "Open position"
  const teamName = (id: string | null | undefined) => teams.find(team => team.id === id)?.name
  const isLead = (role: Role) => !!roleTeams[role.id] && teams.some(team => team.id === roleTeams[role.id] && team.leadRoleId === role.id)
  const scroller = useRef<HTMLDivElement>(null), touched = useRef(false)
  const [menu, setMenu] = useState<{ roleId: string; anchor: HTMLButtonElement } | null>(null)
  // On a narrow screen the chart opens with the top role in the middle, until the person scrolls it themselves.
  const top = chart.nodes.find(n => n.level === 0 && !n.advisor) ?? chart.nodes[0]
  const topCenter = top ? top.x + C.cardW / 2 : 0
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el || touched.current || el.scrollWidth <= el.clientWidth) return
    const pad = parseFloat(getComputedStyle(el).paddingLeft) || 0
    el.scrollLeft = Math.max(0, pad + topCenter - el.clientWidth / 2)
  }, [topCenter, chart.width])
  const touch = () => { touched.current = true }
  const byId = new Map(roles.map(r => [r.id, r]))
  const members = (teamId: string) => roles.filter(r => r.fn !== "advisor" && roleTeams[r.id] === teamId).length
  const verb = onRoleTeam ? "edit team" : "show team"
  const menuRole = menu ? byId.get(menu.roleId) : undefined

  return <section className="rt-chart" data-testid="org-chart" aria-label="Roles and teams chart">
    <div className="rt-legend" role="group" aria-label="Teams" data-testid="team-legend">
      {teams.map(team => {
        const n = members(team.id), pressed = selected?.kind === "team" && selected.id === team.id
        return <button key={team.id} type="button" className={`rt-chip wfx-tone-${teamTone(teams, team.id)}`} data-testid="team-chip" data-team-id={team.id} aria-pressed={pressed} aria-label={`${team.name}, ${n} ${n === 1 ? "role" : "roles"}, ${verb}`} onClick={() => onSelect({ kind: "team", id: team.id })}>
          <span className="rt-dot" aria-hidden="true" />{team.name}{" "}<span className="rt-chip-count" aria-hidden="true">{n}</span>
        </button>
      })}
    </div>
    <div ref={scroller} className="rt-scroll" tabIndex={0} role="group" aria-label="Organization chart, scrolls sideways" onPointerDown={touch} onWheel={touch} onKeyDown={touch} onTouchStart={touch}>
      <div className="rt-canvas" style={{ width: chart.width, height: chart.height }}>
        <svg className="rt-lines" width={chart.width} height={chart.height} aria-hidden="true">
          {chart.edges.map(e => <path key={`${e.from}-${e.to}`} className={e.kind === "advisory" ? "advisory" : undefined} d={e.d} />)}
        </svg>
        {chart.zones.map(z => {
          const label = zoneLabel(z), pressed = selected?.kind === "team" && selected.id === z.teamId
          // A click anywhere on a team's coloured area opens the team (pointer only); its label is the keyboard way in.
          return <div key={z.key} data-testid="team-zone" data-team-id={z.teamId ?? ""} className={`rt-zone ${z.tone === null ? "is-none" : `wfx-tone-${z.tone}`}${pressed ? " is-selected" : ""}`} style={{ left: z.x, top: z.y, width: z.width, height: z.height }} onClick={z.teamId ? event => { if (event.target === event.currentTarget) onSelect({ kind: "team", id: z.teamId! }) } : undefined}>
            {z.teamId ? <button type="button" className="rt-pill" aria-pressed={pressed} aria-label={`${label}, ${verb}`} title={label} onClick={() => onSelect({ kind: "team", id: z.teamId! })}>{label}</button> : <span className="rt-pill">{label}</span>}
          </div>
        })}
        {chart.nodes.map(n => {
          const role = byId.get(n.id)!, who = officer(role), pressed = selected?.kind === "role" && selected.id === n.id, lead = isLead(role)
          const team = teamName(n.teamId) ?? NOT_IN_TEAM
          return <div key={n.id} data-testid={`role-card-${n.id}`} className={`rt-card ${n.tone === null ? "is-none" : `wfx-tone-${n.tone}`}${n.advisor ? " is-advisor" : ""}${role.holderId ? "" : " is-open"}${onRoleTeam && !n.advisor ? " has-menu" : ""}${pressed ? " is-selected" : ""}`} style={{ left: n.x, top: n.y, width: C.cardW, height: C.cardH }}>
            {/* The spaces keep the visible text ("President Alex Rivera · Lead") inside the accessible name (WCAG 2.5.3). */}
            <button type="button" className="rt-card-main" aria-pressed={pressed} aria-label={`${n.title}, ${who}${lead ? " · Lead" : ""}`} title={`${n.title} · ${who}${lead ? " · Team lead" : ""}`} onClick={() => onSelect({ kind: "role", id: n.id })}>
              <strong>{n.title}</strong>{" "}<span>{who}{lead && <b className="rt-lead"> · Lead</b>}</span>
            </button>
            {onRoleTeam && !n.advisor && <button type="button" className="rt-card-team" data-testid="team-menu-button" aria-haspopup="menu" aria-expanded={menu?.roleId === n.id} aria-label={`Team for ${n.title}: ${team}`} title={`Team: ${team}`} onClick={event => { const anchor = event.currentTarget; setMenu(open => open?.roleId === n.id ? null : { roleId: n.id, anchor }) }}>
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M4 6l4 4 4-4" /></svg>
            </button>}
          </div>
        })}
      </div>
    </div>
    <ul className="sr-only">{chart.nodes.map(n => { const role = byId.get(n.id)!; return <li key={n.id}>{n.title}, {role.reportsToId && byId.has(role.reportsToId) ? `reports to ${bossTitle(roles, role)}` : n.advisor ? "advisor" : "top of the chart"}, {teamName(n.teamId) ?? "not in a team"}{isLead(role) ? ", team lead" : ""}</li> })}</ul>
    {menu && menuRole && onRoleTeam && <TeamMenu anchor={menu.anchor} title={menuRole.displayName.trim() || "Untitled role"} teams={teams} current={roleTeams[menuRole.id] ?? ""}
      onPick={teamId => { setMenu(null); menu.anchor.focus(); if (teamId !== (roleTeams[menuRole.id] ?? "")) onRoleTeam(menuRole.id, teamId) }}
      onEdit={teamId => { setMenu(null); onSelect({ kind: "team", id: teamId }) }}
      onClose={refocus => { setMenu(null); if (refocus) menu.anchor.focus() }} />}
  </section>
}

/**
 * The team menu of a role card: one choice per team and "Not in a team" (menuitemradio, the current one checked), then "Edit
 * {team}" for the role's own team. Opens under its button (fixed, so the chart's scroll box cannot cut it off) with focus on the
 * checked choice. Arrow keys, Home and End move; Escape closes and returns to the button; Tab or a click outside closes it. Scrolling
 * or a resize moves it with its button, and closes it once the button is out of sight.
 */
function TeamMenu({ anchor, title, teams, current, onPick, onEdit, onClose }: {
  anchor: HTMLElement; title: string; teams: readonly WorkflowTeam[]; current: string
  onPick: (teamId: string) => void; onEdit: (teamId: string) => void; onClose: (refocus: boolean) => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  useEffect(() => { close.current = onClose }, [onClose])
  const [at, setAt] = useState(() => place(anchor))
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const next = place(anchor, el.offsetHeight)
    // Placed before focusing, and focused without scrolling: on a phone a scroll from the focus would close the menu it just opened.
    el.style.left = `${next.left}px`; el.style.top = `${next.top}px`
    setAt(next)
    const checked = el.querySelector<HTMLElement>('[aria-checked="true"]') ?? el.querySelector<HTMLElement>("button")
    checked?.focus({ preventScroll: true })
  }, [anchor])
  useEffect(() => {
    const outside = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node) && !anchor.contains(event.target as Node)) close.current(false) }
    // When the page or the chart scrolls, or the window resizes, the menu follows its button, and closes only once the button has
    // left the window or the chart's box. A scroll
    // that lands just after the tap (a phone still settling, or a scroll into view before the tap) no longer shuts the menu it opened.
    // Scrolling the menu's own list changes nothing.
    const away = (event: Event) => {
      if (event.target instanceof Node && box.current?.contains(event.target)) return
      const r = anchor.getBoundingClientRect(), chartBox = anchor.closest(".rt-scroll")?.getBoundingClientRect()
      const gone = r.bottom < 0 || r.top > window.innerHeight || r.right < 0 || r.left > window.innerWidth
        || (!!chartBox && (r.right <= chartBox.left || r.left >= chartBox.right || r.bottom <= chartBox.top || r.top >= chartBox.bottom))
      if (gone) close.current(false)
      else setAt(place(anchor, box.current?.offsetHeight ?? 0))
    }
    document.addEventListener("pointerdown", outside, true)
    window.addEventListener("resize", away)
    window.addEventListener("scroll", away, true)
    return () => { document.removeEventListener("pointerdown", outside, true); window.removeEventListener("resize", away); window.removeEventListener("scroll", away, true) }
  }, [anchor])
  const keys = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const items = [...(box.current?.querySelectorAll<HTMLElement>("button") ?? [])]
    const i = items.indexOf(document.activeElement as HTMLElement)
    const go = (n: number) => { event.preventDefault(); items[(n + items.length) % items.length]?.focus() }
    if (event.key === "ArrowDown") go(i + 1)
    else if (event.key === "ArrowUp") go(i - 1)
    else if (event.key === "Home") go(0)
    else if (event.key === "End") go(items.length - 1)
    else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(true) }
    else if (event.key === "Tab") onClose(false)
  }
  const own = teams.find(team => team.id === current)
  const item = (teamId: string, name: string, tone: number | null) => <button key={teamId || "none"} type="button" role="menuitemradio" aria-checked={current === teamId} className={tone === null ? "is-none" : `wfx-tone-${tone}`} tabIndex={-1} onClick={() => onPick(teamId)}>
    <span className="rt-dot" aria-hidden="true" />{name}
  </button>
  // Portalled to <body>, as the dialogs are, so no scroll box or transformed ancestor can clip or move it.
  return createPortal(<div ref={box} className="rt-menu" role="menu" aria-label={`Team for ${title}`} data-testid="team-menu" style={{ left: at.left, top: at.top }} onKeyDown={keys}>
    {teams.map(team => item(team.id, team.name, teamTone(teams, team.id)))}
    {item("", NOT_IN_TEAM, null)}
    {own && <><div className="rt-menu-sep" role="separator" /><button type="button" role="menuitem" tabIndex={-1} onClick={() => onEdit(own.id)}>Edit {own.name}</button></>}
  </div>, document.body)
}

const MENU_W = 240
/** Under the button, kept inside the window (above it when there is no room below). */
function place(anchor: HTMLElement, height = 0): { left: number; top: number } {
  const r = anchor.getBoundingClientRect(), gap = 4, margin = 8
  const left = Math.max(margin, Math.min(r.right - MENU_W, window.innerWidth - MENU_W - margin))
  const below = r.bottom + gap
  const top = height && below + height > window.innerHeight - margin ? Math.max(margin, r.top - gap - height) : below
  return { left, top }
}
