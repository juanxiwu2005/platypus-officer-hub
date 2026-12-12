import { useRef, useState, type KeyboardEvent } from "react"
import { useStore } from "../data/store"
import { profilePatch } from "../data/settings"
import type { Person } from "../data/types"
import { GRID_FROM, GRID_ROWS, GRID_STEP, availabilityKey, cellKey, cellsToSlots, slotsToCells, sundayOf, weeklySlotsOn } from "../engine/team"
import { addDays, fmtShort, fromISO } from "../lib/dates"
import { sameJson } from "../lib/sameJson"

/** "6:00 pm"; short form "6p" for hour ticks. */
export const clock = (m: number, short = false) => {
  const h = Math.floor(m / 60), mm = m % 60, h12 = ((h + 11) % 12) + 1, ap = h < 12 ? "am" : "pm"
  return short ? `${h12}${mm ? `:${String(mm).padStart(2, "0")}` : ""}${ap[0]}` : `${h12}:${String(mm).padStart(2, "0")} ${ap}`
}
/** "6:00–7:00 pm", or "11:30 am–12:30 pm" across noon. */
export const range = (from: number, to: number) => {
  const a = clock(from), b = clock(to)
  return a.slice(-2) === b.slice(-2) ? `${a.slice(0, -3)}–${b}` : `${a}–${b}`
}
/** "Mon Oct 26": the full date, so a suggested time never needs the When field to make sense. */
export const dayLabel = (date: string) => `${fromISO(date).toLocaleDateString("en-US", { weekday: "short" })} ${fmtShort(date)}`
const weekLabel = (start: string) => `${fmtShort(start)} – ${fmtShort(addDays(start, 6))}`
const hourTag = (k: number) => k % 2 ? "" : clock(GRID_FROM + k * GRID_STEP, true)

/** Weekday evenings: Monday to Friday, 6:00 to 9:00 pm. */
const EVENINGS = [1, 2, 3, 4, 5].flatMap(day => Array.from({ length: 6 }, (_, i) => cellKey(day, (18 * 60 - GRID_FROM) / GRID_STEP + i)))

type Kind = "week" | "once" | "off" | ""
const KIND_LABEL: Record<Kind, string> = { week: "available every week", once: "available only this week", off: "usually available, off this week", "": "not available" }
/** What one person's availability is made of: the usual week ("weekday:row") and one-off changes ("date:row" → free or not). */
interface Draft { weekly: Set<string>; overrides: Record<string, boolean> }
type Saved = Pick<Person, "freeSlots" | "weeklyAvailabilityHistory" | "availabilityOverrides">

const sameSet = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every(x => b.has(x))

/** Whether a person has at least one usual (every-week) half hour on the grid, as of `today`: what onboarding requires (Juanxi 2026-12-12). */
export const hasWeeklyAvailability = (p: Pick<Person, "freeSlots" | "weeklyAvailabilityHistory">, today: string) =>
  slotsToCells(weeklySlotsOn(p as Person, today)).size > 0

export interface MyAvailabilityProps {
  /**
   * Onboarding's required availability step (Juanxi 2026-12-12): the grid is editable from the start and changes apply to Every week.
   * The week arrows, Every week / Only this week and Edit / Done are hidden; Weekday evenings, Clear and Undo stay. The person's own
   * seat saves only its weekly times (saveProfile with fieldsOnly), so the rest of their setup is still saved once, on the last screen.
   */
  onboarding?: boolean
  /** Whose times: the viewer by default. The local member preview passes the previewed officer and the club's invite code. */
  personId?: string
  invite?: string
}

/**
 * My availability (Meeting time v6, option C, Juanxi 2026-12-02). The grid is view-only until Edit. Edit shows
 * Every week / Only this week (always starting on Every week), Weekday evenings, Clear (asked first) and Undo.
 * Every-week time is teal, only-this-week time is purple, and a usual half hour taken off this week is an empty cell
 * with a teal edge. Only this week draws a dashed purple frame that names the week.
 */
export function MyAvailability({ onboarding = false, personId, invite }: MyAvailabilityProps = {}) {
  const { state, dispatch } = useStore()
  const me = state.people.find(p => p.id === (personId ?? state.viewerId)) ?? state.people[0]
  const [week, setWeek] = useState(0)
  const [editing, setEditing] = useState(onboarding)
  const [scope, setScope] = useState<"week" | "once">("week")
  const [confirming, setConfirming] = useState(false)
  const [draft, setDraftState] = useState<Draft | null>(null)
  const draftRef = useRef<Draft | null>(null)
  const setDraft = (d: Draft | null) => { draftRef.current = d; setDraftState(d) }
  const [cur, setCur] = useState<[number, number]>([0, 0])
  const history = useRef<Saved[]>([])
  const [, bump] = useState(0)
  const paint = useRef<{ on: boolean; last: [number, number] } | null>(null)
  const box = useRef<HTMLDivElement>(null)

  const start = addDays(sundayOf(state.today), week * 7)
  const dates = Array.from({ length: 7 }, (_, i) => addDays(start, i))
  const saved: Draft = { weekly: slotsToCells(weeklySlotsOn(me, state.today)), overrides: me.availabilityOverrides ?? {} }
  const now = draft ?? saved
  // Every day of the shown week can be edited, the days before today included (Juanxi 2026-12-02).
  const kind = (date: string, k: number, d: Draft = now): Kind => {
    const w = d.weekly.has(cellKey(fromISO(date).getDay(), k)), x = d.overrides[availabilityKey(date, GRID_FROM + k * GRID_STEP)]
    if (x === true) return w ? "week" : "once"
    if (x === false) return w ? "off" : ""
    return w ? "week" : ""
  }
  const isFree = (date: string, k: number, d: Draft = now) => { const c = kind(date, k, d); return c === "week" || c === "once" }

  const snapshot = (): Saved => ({ freeSlots: me.freeSlots, weeklyAvailabilityHistory: me.weeklyAvailabilityHistory, availabilityOverrides: me.availabilityOverrides })
  // The weekly times are part of the profile; the one-off times are saved on their own (saveAvailability), each only when it changed.
  const save = (next: Saved) => {
    if (!sameJson(next.freeSlots, me.freeSlots) || !sameJson(next.weeklyAvailabilityHistory ?? [], me.weeklyAvailabilityHistory ?? [])) {
      const weekly = { freeSlots: next.freeSlots, weeklyAvailabilityHistory: next.weeklyAvailabilityHistory ?? [] }
      // Onboarding saves only the weekly times (also for an officer whose email is still blank) and leaves setup unfinished until Done.
      dispatch(onboarding
        ? { type: "saveProfile", personId: me.id, fieldsOnly: true, patch: weekly, ...(invite && me.id !== state.viewerId ? { invite } : {}) }
        : { type: "saveProfile", personId: me.id, patch: { ...profilePatch(me), ...weekly } })
    }
    if (!sameJson(next.availabilityOverrides ?? {}, me.availabilityOverrides ?? {})) dispatch({ type: "saveAvailability", personId: me.id, overrides: next.availabilityOverrides ?? {} })
  }
  /** Saves a changed draft, remembering what was there before so Undo can bring it back. */
  const commit = (d: Draft) => {
    const weeklyChanged = !sameSet(d.weekly, saved.weekly)
    const overridesChanged = !sameJson(d.overrides, saved.overrides)
    setDraft(null)
    if (!weeklyChanged && !overridesChanged) return
    history.current = [...history.current.slice(-29), snapshot()]
    const freeSlots = weeklyChanged ? cellsToSlots(d.weekly, me.freeSlots) : me.freeSlots
    const kept = me.weeklyAvailabilityHistory?.filter(v => v.startsOn < state.today) ?? [{ startsOn: "0000-01-01", freeSlots: me.freeSlots }]
    save({ freeSlots, weeklyAvailabilityHistory: weeklyChanged ? [...kept, { startsOn: state.today, freeSlots }] : me.weeklyAvailabilityHistory, availabilityOverrides: d.overrides })
  }
  const undo = () => { const last = history.current.pop(); if (last) { save(last); bump(n => n + 1) } }

  /** One half hour set to free or not, in the chosen scope. */
  const setCell = (d: Draft, date: string, k: number, on: boolean): Draft => {
    const key = availabilityKey(date, GRID_FROM + k * GRID_STEP), wk = cellKey(fromISO(date).getDay(), k)
    const overrides = { ...d.overrides }
    if (scope === "week") {
      const weekly = new Set(d.weekly)
      if (on) weekly.add(wk); else weekly.delete(wk)
      delete overrides[key]
      return { weekly, overrides }
    }
    if (on === d.weekly.has(wk)) delete overrides[key]; else overrides[key] = on
    return { weekly: d.weekly, overrides }
  }
  const paintTo = (d: number, k: number) => {
    const p = paint.current
    if (!p) return
    const [ld, lk] = p.last, steps = Math.max(Math.abs(d - ld), Math.abs(k - lk))
    // Pointer events can be coalesced during a quick drag; fill the straight path so no half hour is skipped.
    let next = draftRef.current ?? saved
    for (let i = 1; i <= steps; i++) {
      const dd = Math.round(ld + (d - ld) * i / steps), kk = Math.round(lk + (k - lk) * i / steps)
      next = setCell(next, dates[dd], kk, p.on)
    }
    setDraft(next)
    p.last = [d, k]
  }
  const endPaint = () => { if (!paint.current) return; paint.current = null; const d = draftRef.current; if (d) commit(d) }
  const toggle = (d: number, k: number) => { if (editing) commit(setCell(saved, dates[d], k, !isFree(dates[d], k, saved))) }

  const keys = (e: KeyboardEvent, d: number, k: number) => {
    const move = ({ ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] } as Record<string, number[]>)[e.key]
    if (!move) return
    e.preventDefault()
    const nd = Math.min(6, Math.max(0, d + move[0])), nk = Math.min(GRID_ROWS - 1, Math.max(0, k + move[1]))
    setCur([nd, nk]); box.current?.querySelector<HTMLElement>(`[data-pos="${nd}:${nk}"]`)?.focus()
  }

  const freeHours = (d: Draft) => scope === "week" ? d.weekly.size / 2 : dates.reduce((n, date) => n + Array.from({ length: GRID_ROWS }, (_, k) => isFree(date, k, d)).filter(Boolean).length, 0) / 2
  const clear = () => {
    setConfirming(false)
    if (scope === "week") { commit({ weekly: new Set(), overrides: saved.overrides }); return }
    let d = saved
    for (const date of dates) for (let k = 0; k < GRID_ROWS; k++) d = setCell(d, date, k, false)
    commit(d)
  }
  const evenings = () => {
    let d = saved
    for (const date of dates) for (let k = 0; k < GRID_ROWS; k++) if (EVENINGS.includes(cellKey(fromISO(date).getDay(), k))) d = setCell(d, date, k, true)
    if (scope === "week") d = { weekly: new Set([...d.weekly, ...EVENINGS]), overrides: d.overrides }
    commit(d)
  }
  const once = editing && scope === "once"
  const toEdit = () => { setEditing(!editing); setScope("week"); setConfirming(false) }

  return <div className="mt-mine" data-testid="my-availability">
    <div className="mt-tools">
      {!onboarding && <span className="mt-weeknav">
        <button type="button" className="btn small" disabled={week === 0} onClick={() => { setWeek(week - 1); setConfirming(false) }} aria-label="Previous week">‹</button>
        <span>{weekLabel(start)}</span>
        <button type="button" className="btn small" disabled={week >= 20} onClick={() => { setWeek(week + 1); setConfirming(false) }} aria-label="Next week">›</button>
      </span>}
      <span className="mt-grow" />
      {/* The week arrows stay alone on the left; Every week / Only this week sits on the right with the edit tools (Juanxi 2026-12-02). */}
      {editing && !onboarding && <div className="seg" role="group" aria-label="Changes apply to">
        <button type="button" aria-pressed={scope === "week"} onClick={() => { setScope("week"); setConfirming(false) }}>Every week</button>
        <button type="button" aria-pressed={scope === "once"} onClick={() => { setScope("once"); setConfirming(false) }}>Only this week</button>
      </div>}
      {editing && <span className="mt-etools">
        <button type="button" className="btn small" onClick={evenings}>Weekday evenings</button>
        <button type="button" className="btn small" onClick={() => { if (freeHours(saved) > 0) setConfirming(true) }}>Clear</button>
        <button type="button" className="btn small" disabled={!history.current.length} onClick={undo}>↶ Undo</button>
      </span>}
      {!onboarding && <button type="button" className={editing ? "btn small btn-primary" : "btn small"} onClick={toEdit}>{editing ? "Done" : "Edit"}</button>}
    </div>
    {confirming && <div className="mt-confirm" role="alertdialog" aria-label="Confirm clear" data-testid="mt-clear-confirm">
      <span className="small">{scope === "week"
        ? <><b>Clear your whole usual week?</b> This removes all {freeHours(saved)} hours you marked for every week. Your team stops seeing them right away.</>
        : <><b>Clear your availability for {weekLabel(start)} only?</b> {freeHours(saved)} hours that week. Your usual week stays as it is.</>}</span>
      <span className="mt-grow" />
      <button type="button" className="btn small" autoFocus onClick={() => setConfirming(false)}>Cancel</button>
      <button type="button" className="btn small btn-danger" onClick={clear}>{scope === "week" ? "Clear every week" : "Clear this week"}</button>
    </div>}
    <div className={`mt-frame${once ? " once" : ""}`}>
      {once && <p className="mt-cap"><span>Changes apply to {weekLabel(start)} only</span></p>}
      <div className={`mt-grid${editing ? "" : " view"}`} role="grid" aria-label={`${me.name}: availability`} aria-readonly={!editing} data-testid="my-grid" ref={box}
        onPointerMove={e => {
          if (!paint.current) return
          const t = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-pos]")
          if (!t || !box.current?.contains(t)) return
          const [d, k] = t.dataset.pos!.split(":").map(Number)
          paintTo(d, k)
        }} onPointerUp={endPaint} onPointerCancel={endPaint} onPointerLeave={e => { if (e.buttons === 0) endPaint() }}>
        <div className="mt-gr head" role="row"><span />{dates.map(date => <span key={date} role="columnheader" className={date === state.today ? "today" : ""}>{fromISO(date).toLocaleDateString("en-US", { weekday: "short" })}<b>{fromISO(date).getDate()}</b></span>)}</div>
        {Array.from({ length: GRID_ROWS }, (_, k) => <div key={k} className="mt-gr" role="row">
          <span className="mt-h" aria-hidden="true" data-h={hourTag(k)} />
          {dates.map((date, d) => {
            const c = kind(date, k), free = c === "week" || c === "once"
            return <button key={date} type="button" role="gridcell" data-pos={`${d}:${k}`} tabIndex={cur[0] === d && cur[1] === k ? 0 : -1}
              className={`mt-c${c ? ` ${c}` : ""}`} aria-selected={free} aria-disabled={!editing}
              aria-label={`${dayLabel(date)} ${clock(GRID_FROM + k * GRID_STEP)} · ${KIND_LABEL[c]}`}
              onFocus={() => setCur([d, k])}
              onPointerDown={e => {
                if (!editing || e.pointerType === "touch" || e.button !== 0) return
                e.preventDefault()
                paint.current = { on: !free, last: [d, k] }
                try { box.current?.setPointerCapture(e.pointerId) } catch { /* already released */ }
                setDraft(setCell(now, date, k, !free))
              }}
              onClick={e => { if (e.detail === 0 || (e.nativeEvent as PointerEvent).pointerType === "touch") toggle(d, k) }}
              onKeyDown={e => keys(e, d, k)} />
          })}
        </div>)}
      </div>
    </div>
    <div className="mt-keys" aria-hidden="true"><span><i className="w" /> Every week</span>{!onboarding && <><span><i className="o" /> Only this week</span><span><i className="f" /> Usually available, off this week</span></>}</div>
  </div>
}
