import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react"
import { createPortal } from "react-dom"
import type { Person, Role, WorkflowTeam } from "../../data/types"
import { ADVISOR_GROUP, NOT_IN_TEAM, TEAM_CHART, teamOrgChart, teamTone } from "../../engine/teamOrgChart"
import { canMoveRoleToTeam } from "../../data/workflowTeamSettings"
import { bossTitle, holderOf } from "../../data/roleEdits"

export type RolesSelection = { kind: "role"; id: string } | { kind: "team"; id: string }

export interface TeamOrgChartProps {
  roles: Role[]; people: Person[]; teams: readonly WorkflowTeam[]; roleTeams: Readonly<Record<string, string>>
  selected: RolesSelection | null; onSelect: (selection: RolesSelection) => void
  /** Move a role to a team ("" = no team) with the card menu or pointer. Absent when the viewer cannot change teams. */
  onRoleTeam?: (roleId: string, teamId: string) => void
}

/**
 * Settings › People & teams, Chart view (DECISIONS §4): reporting lines, as in the organization chart, with each team drawn as a
 * coloured area around its roles, in the same colours as the Workflow canvas (`wfx-tone-*`, src/styles/fb-10-team-tones.css).
 * The team chips above the chart (every team, also one with no roles yet), a team's coloured area and its label open the team in
 * the side panel's Details tab; a role card opens the role. Whoever may change roles also gets a team menu on each card, which
 * moves the role to another team. The chart scrolls sideways inside its box.
 */
export function TeamOrgChart({ roles, people, teams, roleTeams, selected, onSelect, onRoleTeam }: TeamOrgChartProps) {
  const [cardSizes, setCardSizes] = useState<ReadonlyMap<string, number>>(() => new Map())
  const chart = useMemo(() => teamOrgChart(roles, teams, roleTeams, people, cardSizes), [roles, teams, roleTeams, people, cardSizes])
  const C = TEAM_CHART
  const officer = (role: Role) => holderOf(people, role)?.name.trim() || "Open position"
  const teamName = (id: string | null | undefined) => teams.find(team => team.id === id)?.name
  const isLead = (role: Role) => !!roleTeams[role.id] && teams.some(team => team.id === roleTeams[role.id] && team.leadRoleId === role.id)
  const scroller = useRef<HTMLDivElement>(null), touched = useRef(false)
  const chartRoot = useRef<HTMLElement>(null)
  const { drag, dragStart, skipClick } = useRoleTeamDrag(chartRoot, scroller, onRoleTeam)
  const [menu, setMenu] = useState<{ roleId: string; anchor: HTMLButtonElement } | null>(null)
  useLayoutEffect(() => {
    const content = [...chartRoot.current?.querySelectorAll<HTMLElement>(".rt-card-content") ?? []]
    const button = content[0]?.parentElement, card = button?.parentElement
    if (!button || !card || typeof ResizeObserver === "undefined") return
    const measure = () => {
      const buttonStyle = getComputedStyle(button), cardStyle = getComputedStyle(card)
      const frame = parseFloat(buttonStyle.paddingBlockStart) + parseFloat(buttonStyle.paddingBlockEnd)
        + parseFloat(cardStyle.borderBlockStartWidth) + parseFloat(cardStyle.borderBlockEndWidth)
      const next = new Map(content.map(el => [el.dataset.roleId!, Math.ceil(el.getBoundingClientRect().height + frame)]))
      setCardSizes(previous => next.size === previous.size && [...next].every(([id, h]) => previous.get(id) === h) ? previous : next)
    }
    measure()
    const observer = new ResizeObserver(measure)
    for (const el of content) observer.observe(el)
    return () => observer.disconnect()
  }, [roles, people, teams, roleTeams, onRoleTeam])
  // On a narrow screen the chart opens with the top role in the middle, until the person scrolls it themselves.
  const president = roles.find(role => role.fn === "president")
  const top = chart.nodes.find(n => n.id === president?.id && n.level === 0) ?? chart.nodes.find(n => n.level === 0 && !n.advisor) ?? chart.nodes[0]
  const topCenter = top ? top.x + C.cardW / 2 : 0
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el || touched.current) return
    const center = () => {
      if (touched.current || el.scrollWidth <= el.clientWidth) return
      const pad = parseFloat(getComputedStyle(el).paddingLeft) || 0
      el.scrollLeft = Math.max(0, pad + topCenter - el.clientWidth / 2)
    }
    center()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(center)
    observer.observe(el)
    return () => observer.disconnect()
  }, [topCenter, chart.width])
  const touch = () => { touched.current = true }
  const byId = new Map(roles.map(r => [r.id, r]))
  const members = (teamId: string) => roles.filter(r => r.fn !== "advisor" && roleTeams[r.id] === teamId).length
  const verb = onRoleTeam ? "edit team" : "show team"
  const menuRole = menu ? byId.get(menu.roleId) : undefined

  const dropClass = (teamId: string | null) => teamId !== null && drag?.target === teamId ? " is-drop-target" : ""
  const advisorCount = roles.filter(r => r.fn === "advisor").length
  return <section ref={chartRoot} className="rt-chart" data-testid="org-chart" aria-label="Roles and teams chart">
    <div className="rt-legend" role="group" aria-label="Teams" data-testid="team-legend">
      {teams.map(team => {
        const n = members(team.id), pressed = selected?.kind === "team" && selected.id === team.id
        return <button key={team.id} type="button" className={`rt-chip wfx-tone-${teamTone(teams, team.id)}${dropClass(team.id)}`} data-testid="team-chip" data-team-id={team.id} data-role-team-drop={team.id} aria-pressed={pressed} aria-label={`${team.name}, ${n} ${n === 1 ? "role" : "roles"}, ${verb}`} onClick={() => onSelect({ kind: "team", id: team.id })}>
          <span className="rt-dot" aria-hidden="true" />{team.name}{" "}<span className="rt-chip-count" aria-hidden="true">{n}</span>
        </button>
      })}
      {!!advisorCount && <span className="rt-chip is-none">{ADVISOR_GROUP} <span className="rt-chip-count">{advisorCount}</span></span>}
      {onRoleTeam && <span className={`rt-chip is-none${dropClass("")}`} data-role-team-drop="">{NOT_IN_TEAM}</span>}
    </div>
    <div ref={scroller} className="rt-scroll" tabIndex={0} role="group" aria-label="Organization chart, scrolls sideways" onPointerDown={touch} onWheel={touch} onKeyDown={touch} onTouchStart={touch}>
      <div className="rt-canvas" style={{ width: chart.width, height: chart.height }}>
        <svg className="rt-lines" width={chart.width} height={chart.height} aria-hidden="true">
          {chart.lines.map((line, index) => <path key={index} data-kind={line.kind} data-from={line.from}
            className={`${line.kind === "advisory" ? "advisory " : ""}${selected?.kind === "role" && line.targets.includes(selected.id) ? "is-selected" : ""}`.trim() || undefined} d={line.d} />)}
        </svg>
        {chart.zones.map(z => {
          const label = z.name, pressed = selected?.kind === "team" && selected.id === z.teamId
          const target = z.advisor ? null : z.teamId ?? ""
          // A click anywhere on a team's coloured area opens the team (pointer only); its label is the keyboard way in.
          return <div key={z.key} data-testid="team-zone" data-team-id={z.teamId ?? undefined} data-role-team-drop={target ?? undefined} className={`rt-zone ${z.tone === null ? "is-none" : `wfx-tone-${z.tone}`}${pressed ? " is-selected" : ""}${dropClass(target)}`} style={{ left: z.x, top: z.y, width: z.width, height: z.height, "--rt-label-limit": z.labelWidth === undefined ? undefined : `${z.labelWidth}px` } as CSSProperties} onClick={z.teamId ? event => { if (event.target === event.currentTarget) onSelect({ kind: "team", id: z.teamId! }) } : undefined}>
            {z.teamId ? <button type="button" className="rt-pill" aria-pressed={pressed} aria-label={`${label}, ${verb}`} title={label} onClick={() => onSelect({ kind: "team", id: z.teamId! })}>{label}</button> : <span className="rt-pill" title={label}>{label}</span>}
          </div>
        })}
        {chart.nodes.map(n => {
          const role = byId.get(n.id)!, who = officer(role), pressed = selected?.kind === "role" && selected.id === n.id, lead = isLead(role)
          const team = teamName(n.teamId) ?? NOT_IN_TEAM
          const title = n.title.trim() || "Untitled role"
          const movable = !!onRoleTeam && canMoveRoleToTeam(role)
          const vicePresident = role.fn === "vice_president"
          const labels = [vicePresident ? "Vice president" : "", lead ? "Team lead" : ""].filter(Boolean)
          return <div key={n.id} data-testid={`role-card-${n.id}`} data-role-team-drop={n.advisor ? undefined : n.teamId ?? ""} className={`rt-card ${n.tone === null ? "is-none" : `wfx-tone-${n.tone}`}${n.advisor ? " is-advisor" : ""}${role.holderId ? "" : " is-open"}${movable ? " has-menu" : ""}${pressed ? " is-selected" : ""}${drag?.roleId === n.id ? " is-dragging" : ""}`} style={{ left: n.x, top: n.y, width: C.cardW, height: n.height }}>
            <button type="button" className="rt-card-main" aria-pressed={pressed} aria-label={`${title}, ${who}${labels.length ? ` · ${labels.join(" · ")}` : ""}`} title={[title, who, ...labels].join(" · ")}
              onPointerDown={movable ? event => dragStart(event, n.id, n.teamId ?? "", title, who, n.tone) : undefined}
              onClick={event => { if (event.detail === 0 || !skipClick(n.id)) onSelect({ kind: "role", id: n.id }) }}>
              <span className="rt-card-content" data-role-id={n.id}>
                <strong>{title}</strong>{" "}<span>{who}</span>
                {labels.length > 0 && <span className="rt-card-badges" aria-hidden="true">{labels.map(label => <b className={label === "Vice president" ? "rt-designation" : "rt-lead"} key={label}>{label}</b>)}</span>}
              </span>
            </button>
            {onRoleTeam && movable && <button type="button" className="rt-card-team" data-testid="team-menu-button" aria-haspopup="menu" aria-expanded={menu?.roleId === n.id} aria-label={`Team for ${title}: ${team}`} title={`Team: ${team}`} onClick={event => { const anchor = event.currentTarget; setMenu(open => open?.roleId === n.id ? null : { roleId: n.id, anchor }) }}>
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M4 6l4 4 4-4" /></svg>
            </button>}
          </div>
        })}
      </div>
    </div>
    <ul className="sr-only">{chart.nodes.map(n => { const role = byId.get(n.id)!; return <li key={n.id}>{n.title}, {role.reportsToId && byId.has(role.reportsToId) ? `reports to ${bossTitle(roles, role)}` : n.advisor ? "advisor" : "top of the chart"}, {n.advisor ? ADVISOR_GROUP : teamName(n.teamId) ?? "not in a team"}{isLead(role) ? ", team lead" : ""}</li> })}</ul>
    {drag && createPortal(<div className={`rt-drag-preview ${drag.tone === null ? "is-none" : `wfx-tone-${drag.tone}`}`} data-testid="role-drag-preview" aria-hidden="true" style={{ left: drag.x, top: drag.y }}>
      <strong>{drag.title}</strong><span>{drag.officer}</span>
    </div>, document.body)}
    {menu && menuRole && onRoleTeam && <TeamMenu anchor={menu.anchor} title={menuRole.displayName.trim() || "Untitled role"} teams={teams} current={roleTeams[menuRole.id] ?? ""}
      onPick={teamId => { setMenu(null); menu.anchor.focus(); if (teamId !== (roleTeams[menuRole.id] ?? "")) onRoleTeam(menuRole.id, teamId) }}
      onEdit={teamId => { setMenu(null); onSelect({ kind: "team", id: teamId }) }}
      onClose={refocus => { setMenu(null); if (refocus) menu.anchor.focus() }} />}
  </section>
}

type PixelPoint = { x: number; y: number }
type DragPreview = PixelPoint & { roleId: string; title: string; officer: string; tone: number | null; target: string | null }
type Gesture = {
  pointerId: number
  touch: boolean
  start: PixelPoint
  point: PixelPoint
  role: Omit<DragPreview, keyof PixelPoint | "target">
  source: string
  active: boolean
  timer?: number
  frame?: number
}
const DRAG_DISTANCE = 6
const HOLD_TIME = 350

/** Mouse and pen cross a distance threshold. Touch holds first; swiping before the hold remains native scrolling. */
function useRoleTeamDrag(root: { current: HTMLElement | null }, scroller: { current: HTMLDivElement | null }, onMove: TeamOrgChartProps["onRoleTeam"]) {
  const gesture = useRef<Gesture | null>(null)
  const suppressed = useRef<string | null>(null)
  const latestMove = useRef(onMove)
  latestMove.current = onMove
  const [drag, setDrag] = useState<DragPreview | null>(null)

  const hitTarget = ({ x, y }: PixelPoint, source: string) => {
    const target = document.elementFromPoint?.(x, y)?.closest<HTMLElement>("[data-role-team-drop]")
    return target && root.current?.contains(target) && target.dataset.roleTeamDrop !== source ? target.dataset.roleTeamDrop! : null
  }

  function stop(current: Gesture, publish = true) {
    window.clearTimeout(current.timer)
    if (current.frame !== undefined) window.cancelAnimationFrame(current.frame)
    gesture.current = null
    if (current.active) {
      suppressed.current = current.role.roleId
      if (publish) setDrag(null)
    }
  }

  function paint(current: Gesture) {
    if (gesture.current !== current || !current.active) return
    const { point } = current
    const box = scroller.current
    const bounds = box?.getBoundingClientRect()
    let scrolling = false
    if (box && bounds && point.y >= bounds.top && point.y <= bounds.bottom && point.x >= bounds.left && point.x <= bounds.right) {
      const shift = point.x < bounds.left + 28 ? -8 : point.x > bounds.right - 28 ? 8 : 0
      const before = box.scrollLeft
      if (shift) box.scrollLeft += shift
      scrolling = before !== box.scrollLeft
    }
    setDrag({ ...current.role, ...point, target: hitTarget(point, current.source) })
    if (scrolling && current.frame === undefined) current.frame = window.requestAnimationFrame(() => { current.frame = undefined; paint(current) })
  }

  function dragStart(event: ReactPointerEvent<HTMLButtonElement>, roleId: string, source: string, title: string, officer: string, tone: number | null) {
    if (gesture.current || event.button !== 0 || event.isPrimary === false) return
    suppressed.current = null
    const point = { x: event.clientX, y: event.clientY }
    const current: Gesture = { pointerId: event.pointerId, touch: event.pointerType === "touch", start: point, point, role: { roleId, title, officer, tone }, source, active: false }
    gesture.current = current
    if (current.touch) current.timer = window.setTimeout(() => { current.active = true; paint(current) }, HOLD_TIME)
  }

  useEffect(() => {
    const update = (current: Gesture, point: PixelPoint) => {
      current.point = point
      if (!current.active && Math.hypot(point.x - current.start.x, point.y - current.start.y) >= DRAG_DISTANCE) {
        if (current.touch) { stop(current); return }
        current.active = true
      }
      if (current.active) paint(current)
    }
    const move = (event: PointerEvent) => {
      const current = gesture.current
      if (!current || current.pointerId !== event.pointerId) return
      update(current, { x: event.clientX, y: event.clientY })
    }
    const moveTouch = (event: TouchEvent) => {
      const current = gesture.current
      if (!current?.touch || !current.active || event.touches.length !== 1) return
      // Keep the long-press gesture out of the browser's native panning after it has started.
      if (event.cancelable) event.preventDefault()
      const point = event.touches[0]
      update(current, { x: point.clientX, y: point.clientY })
    }
    const end = (event: PointerEvent) => {
      const current = gesture.current
      if (!current || current.pointerId !== event.pointerId) return
      const target = current.active ? hitTarget({ x: event.clientX, y: event.clientY }, current.source) : null
      stop(current)
      if (target !== null) latestMove.current?.(current.role.roleId, target)
    }
    const cancel = (event: PointerEvent) => {
      const current = gesture.current
      if (current && current.pointerId === event.pointerId) stop(current)
    }
    const contextMenu = (event: MouseEvent) => { if (gesture.current?.active) event.preventDefault() }
    const escape = (event: KeyboardEvent) => {
      const current = gesture.current
      if (!current || event.key !== "Escape") return
      event.preventDefault()
      event.stopPropagation()
      stop(current)
    }
    const blur = () => { if (gesture.current) stop(gesture.current) }
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", end)
    window.addEventListener("pointercancel", cancel)
    window.addEventListener("touchmove", moveTouch, { passive: false })
    window.addEventListener("contextmenu", contextMenu, true)
    window.addEventListener("keydown", escape, true)
    window.addEventListener("blur", blur)
    return () => {
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", end)
      window.removeEventListener("pointercancel", cancel)
      window.removeEventListener("touchmove", moveTouch)
      window.removeEventListener("contextmenu", contextMenu, true)
      window.removeEventListener("keydown", escape, true)
      window.removeEventListener("blur", blur)
      if (gesture.current) stop(gesture.current, false)
    }
  }, [root, scroller])

  return { drag, dragStart, skipClick: (roleId: string) => suppressed.current === roleId }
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
