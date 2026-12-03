import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react"
import { useStore } from "../data/store"
import { GRID_FROM, GRID_ROWS, GRID_STEP, GRID_TO, MEETING_DRAFT_DETAILS, MEETING_DRAFT_TITLE, availableFor, availableAt, calendarDraftUrl, hhmm, suggestMeetingTimes, teamMemberIds } from "../engine/team"
import { addDays, fromISO } from "../lib/dates"
import { officers } from "../data/permissions"
import { Avatar } from "./ui"
import { icsDataUrl, icsFileName, meetingIcs } from "../lib/ics"
import { MyAvailability, clock, dayLabel, range } from "./MyAvailability"

/** Quick lengths beside When. The grid works in half hours, so there is no 45 minutes. */
const LENGTHS = [[30, "30 min"], [60, "1 hr"], [120, "2 hr"]] as const
/** How far ahead When can go, in days (the same twenty weeks the availability grid offers). */
const DAYS_AHEAD = 20 * 7
const first = (name: string) => name.split(" ")[0]
const rowFrom = (k: number) => GRID_FROM + k * GRID_STEP

/**
 * Meeting time (v6, Juanxi 2026-12-02): "Schedule a meeting" works like a calendar app's scheduling view, with
 * attendees, When, three suggested times and one row per attendee across the chosen day; "My availability" is the
 * When2meet-style grid where you mark your own time.
 */
export function MeetingFinder() {
  const [view, setView] = useState<"schedule" | "mine">("schedule")
  return <section className="card mt" data-testid="meeting-finder" aria-labelledby="mf-h">
    <header className="mt-head"><h2 id="mf-h">Meeting time</h2>
      <div className="seg" role="group" aria-label="Meeting time view">
        <button type="button" aria-pressed={view === "schedule"} onClick={() => setView("schedule")}>Schedule a meeting</button>
        <button type="button" aria-pressed={view === "mine"} onClick={() => setView("mine")}>My availability</button>
      </div>
    </header>
    {view === "schedule" ? <ScheduleMeeting /> : <MyAvailability />}
  </section>
}

function ScheduleMeeting() {
  const { state } = useStore()
  const meId = state.viewerId
  const team = officers(state)
  const [title, setTitle] = useState("Officer check-in")
  const [ids, setIds] = useState<string[]>(() => [...new Set([meId, ...team.map(p => p.id)])])
  const [length, setLength] = useState(60)
  const suggestions = useMemo(() => suggestMeetingTimes(state, ids, length), [state, ids, length])
  // Start on the first suggestion, or today at 6:00 pm when nothing fits.
  const [pick, setPick] = useState(() => { const s = suggestions[0]; return s ? { date: s.date, from: s.from } : { date: state.today, from: 18 * 60 } })
  const { date, from } = pick
  const to = Math.min(GRID_TO, from + length)
  const dayIndex = Math.round((fromISO(date).getTime() - fromISO(state.today).getTime()) / 864e5)
  const people = ids.map(id => state.people.find(p => p.id === id)).filter(p => !!p)
  const freeNow = people.filter(p => availableFor(p, date, from, to))

  const setStart = (start: number) => setPick({ date, from: Math.max(GRID_FROM, Math.min(start, GRID_TO - length)) })
  const setLen = (n: number) => { setLength(n); if (from + n > GRID_TO) setPick({ date, from: GRID_TO - n }) }
  // Everyone picked except you goes on the draft's guest list; Google Calendar sends nothing until you save there.
  const draft = calendarDraftUrl(date, hhmm(from), hhmm(to), title, people.filter(p => p.id !== meId).map(p => p.email))
  // Calendar option A: the same meeting as a file for Apple Calendar or any other calendar app.
  const ics = icsDataUrl(meetingIcs({ date, from: hhmm(from), to: hhmm(to), title: title.trim() || MEETING_DRAFT_TITLE, details: MEETING_DRAFT_DETAILS, stampDate: state.today }))

  return <div className="mt-schedule">
    <div className="mt-form">
      <label htmlFor="mt-title">Title</label>
      <input id="mt-title" className="mt-title" value={title} onChange={e => setTitle(e.target.value)} />
      <span className="mt-fl" id="mt-att-l">Attendees</span>
      <Attendees ids={ids} setIds={setIds} meId={meId} />
      <span className="mt-fl">When</span>
      <div className="mt-when">
        <span className="mt-date">
          <button type="button" className="btn small" aria-label="Previous day" disabled={dayIndex <= 0} onClick={() => setPick({ date: addDays(date, -1), from })}>‹</button>
          <span data-testid="mt-date">{dayLabel(date)}</span>
          <button type="button" className="btn small" aria-label="Next day" disabled={dayIndex >= DAYS_AHEAD} onClick={() => setPick({ date: addDays(date, 1), from })}>›</button>
        </span>
        <select aria-label="Start time" value={from} onChange={e => setStart(Number(e.target.value))}>
          {Array.from({ length: GRID_ROWS }, (_, k) => <option key={k} value={rowFrom(k)}>{clock(rowFrom(k))}</option>)}
        </select>
        <span className="muted">to</span>
        <select aria-label="End time" value={to} onChange={e => setLen(Number(e.target.value) - from)}>
          {Array.from({ length: GRID_ROWS }, (_, k) => rowFrom(k + 1)).filter(m => m > from).map(m => <option key={m} value={m}>{clock(m)}</option>)}
        </select>
        <span className="mt-lens" role="group" aria-label="Length">
          {LENGTHS.map(([n, label]) => <button key={n} type="button" className="chip" aria-pressed={length === n} onClick={() => setLen(n)}>{label}</button>)}
        </span>
      </div>
      <span className="mt-fl">Suggested</span>
      <div className="mt-sugg" data-testid="mt-suggestions">
        {ids.length < 2 ? <span className="small muted">Add attendees to see suggested times.</span>
          : suggestions.length ? suggestions.map(s => {
            const on = s.date === date && s.from === from
            const busy = s.busy.map(id => first(state.people.find(p => p.id === id)!.name))
            return <button key={s.date} type="button" className={`mt-sg${busy.length ? " near" : ""}`} aria-pressed={on} onClick={() => setPick({ date: s.date, from: s.from })}>
              {dayLabel(s.date)} · {range(s.from, s.to)}{busy.length ? ` · ${busy[0]} busy` : ""}
            </button>
          })
          : <span className="small muted">No time works in the next 4 weeks. Try a shorter meeting or another date.</span>}
      </div>
    </div>
    <div className="mt-dayhead"><h3 data-testid="mt-day-summary">{dayLabel(date)} · {freeNow.length} of {people.length} free</h3>
      <span className="mt-legend" aria-hidden="true"><i className="f" /> Free <i className="x" /> Not free</span>
    </div>
    <DayBoard date={date} from={from} length={length} people={people} meId={meId} freeIds={freeNow.map(p => p.id)}
      onMove={start => setStart(start)} onResize={n => setLen(Math.max(GRID_STEP, Math.min(n, GRID_TO - from)))} />
    <div className="mt-actions"><a className="btn" href={ics} download={icsFileName(date, hhmm(from))} data-testid="mt-ics">Apple (.ics)</a><a className="btn btn-primary" target="_blank" rel="noreferrer" href={draft} data-testid="mt-draft">Draft invite</a></div>
  </div>
}

/** Attendee chips with a picker: Settings teams for quick add, then people. You always attend. */
function Attendees({ ids, setIds, meId }: { ids: string[]; setIds: (ids: string[]) => void; meId: string }) {
  const { state } = useStore()
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState("")
  const box = useRef<HTMLDivElement>(null)
  const team = officers(state)
  const teams = [{ id: "all", name: "Whole team", ids: team.map(p => p.id) },
    ...(state.org.workflowTeams ?? []).map(t => ({ id: t.id, name: t.name, ids: teamMemberIds(state, t.id).filter(id => team.some(p => p.id === id)) })).filter(t => t.ids.some(id => id !== meId))]
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) { setOpen(false); setQ("") } }
    document.addEventListener("pointerdown", away)
    return () => document.removeEventListener("pointerdown", away)
  }, [open])
  const match = (s: string) => s.toLowerCase().includes(q.trim().toLowerCase())
  const role = (roleId: string) => state.roles.find(r => r.id === roleId)?.displayName ?? ""
  const shownTeams = teams.filter(t => match(t.name))
  const shownPeople = team.filter(p => p.id !== meId && (match(p.name) || match(role(p.roleId))))
  const toggleTeam = (t: { ids: string[] }) => {
    const all = t.ids.every(id => ids.includes(id))
    setIds(all ? ids.filter(id => id === meId || !t.ids.includes(id)) : [...new Set([...ids, ...t.ids])])
  }
  const togglePerson = (id: string) => setIds(ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id])
  return <div className="mt-att" ref={box} role="group" aria-labelledby="mt-att-l" data-testid="mt-attendees" onKeyDown={e => { if (e.key === "Escape" && open) { setOpen(false); setQ("") } }}>
    {ids.map(id => {
      const p = state.people.find(x => x.id === id)
      if (!p) return null
      return <span key={id} className="mt-pc"><Avatar name={p.name} size="sm" />{id === meId ? "You" : first(p.name)}
        {id !== meId && <button type="button" aria-label={`Remove ${first(p.name)}`} onClick={() => togglePerson(id)}>×</button>}</span>
    })}
    <button type="button" className="mt-add" aria-expanded={open} onClick={() => { setOpen(!open); setQ("") }}>+ Add</button>
    {open && <div className="mt-pop" role="dialog" aria-label="Add attendees">
      <input autoFocus aria-label="Search a name, role or team" placeholder="Search a name, role or team" value={q} onChange={e => setQ(e.target.value)} />
      {shownTeams.length > 0 && <><h4>Teams</h4>{shownTeams.map(t => <button key={t.id} type="button" className="mt-it" aria-pressed={t.ids.every(id => ids.includes(id))} onClick={() => toggleTeam(t)}>
        <span className="ck" aria-hidden="true">{t.ids.every(id => ids.includes(id)) ? "✓" : ""}</span>{t.name}<span className="r">{t.ids.filter(id => id !== meId).map(id => first(state.people.find(p => p.id === id)!.name)).join(", ")}</span></button>)}</>}
      {shownPeople.length > 0 && <><h4>People</h4>{shownPeople.map(p => <button key={p.id} type="button" className="mt-it" aria-pressed={ids.includes(p.id)} onClick={() => togglePerson(p.id)}>
        <span className="ck" aria-hidden="true">{ids.includes(p.id) ? "✓" : ""}</span><Avatar name={p.name} size="sm" />{p.name}<span className="r">{role(p.roleId)}</span></button>)}</>}
      {!shownTeams.length && !shownPeople.length && <p className="small muted">Nobody by that name.</p>}
    </div>}
  </div>
}

/** One row per attendee across the chosen day. Click a row to move the meeting; drag the box, or its right edge to resize. */
function DayBoard({ date, from, length, people, meId, freeIds, onMove, onResize }: {
  date: string; from: number; length: number; people: { id: string; name: string }[]; meId: string; freeIds: string[]
  onMove: (start: number) => void; onResize: (length: number) => void
}) {
  const { state } = useStore()
  const board = useRef<HTMLDivElement>(null)
  const drag = useRef<{ kind: "move" | "len"; off: number } | null>(null)
  const k0 = (from - GRID_FROM) / GRID_STEP, span = length / GRID_STEP
  const slotAt = (x: number) => {
    const track = board.current?.querySelector(".mt-track")?.getBoundingClientRect()
    if (!track || !track.width) return k0
    return Math.max(0, Math.min(GRID_ROWS - 1, Math.floor((x - track.left) / (track.width / GRID_ROWS))))
  }
  const clash = freeIds.length < people.length
  return <div className="mt-scroll"><div className="mt-board" ref={board} data-testid="mt-board"
    onPointerDown={e => {
      const t = e.target as HTMLElement
      if (e.button || !t.closest(".mt-track, .mt-band")) return
      e.preventDefault()
      const s = slotAt(e.clientX)
      if (t.classList.contains("mt-grip")) drag.current = { kind: "len", off: 0 }
      else if (t.closest(".mt-band")) drag.current = { kind: "move", off: s - k0 }
      else { drag.current = { kind: "move", off: 0 }; onMove(rowFrom(s)) }
      try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* the pointer already left */ }
    }}
    onPointerMove={e => {
      const d = drag.current
      if (!d) return
      const s = slotAt(e.clientX)
      if (d.kind === "len") onResize(Math.max(1, s - k0 + 1) * GRID_STEP)
      else onMove(rowFrom(s - d.off))
    }}
    onPointerUp={() => { drag.current = null }} onPointerCancel={() => { drag.current = null }}>
    <div className="mt-row axis" aria-hidden="true"><span /><div className="mt-ticks">{Array.from({ length: GRID_ROWS }, (_, k) => <span key={k} data-h={k % 2 ? "" : clock(rowFrom(k), true)} />)}</div></div>
    {people.map(p => {
      const yes = freeIds.includes(p.id), person = state.people.find(x => x.id === p.id)!
      return <div key={p.id} className="mt-row" data-testid={`mt-row-${p.id}`}>
        <span className="mt-who"><span className={`mt-mark ${yes ? "ok" : "no"}`} role="img" aria-label={yes ? "Free" : "Not free"}>{yes ? "✓" : "✕"}</span><Avatar name={p.name} size="sm" />{p.id === meId ? "You" : p.name}</span>
        <div className="mt-track" aria-hidden="true">{Array.from({ length: GRID_ROWS }, (_, k) => <i key={k} className={availableAt(person, date, rowFrom(k)) ? "on" : "off"} />)}</div>
      </div>
    })}
    <div className={`mt-band${clash ? " clash" : ""}`} style={{ "--k": k0, "--n": span } as CSSProperties} aria-hidden="true"><span className="mt-grip" /></div>
  </div></div>
}
