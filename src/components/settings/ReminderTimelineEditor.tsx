import { useId, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react"
import type { ReminderMode } from "../../data/types"
import { RECOVERY_AFTER_OVERDUE_DAYS } from "../../data/settingsDefaults"
import { addDays, daysBetween, fmtLong, fmtShort, fromISO } from "../../lib/dates"
import {
  TIMELINE_EXAMPLE, TIMELINE_KEYS, countsBack, moveTimelineTo, packRows, stepTimeline, timelineDates, timelineLimits, timelineValue,
  toggleStage, type TimelineKey, type TimelineValues,
} from "./reminderTimeline"
import "../../styles/st-03-reminder-timeline.css"

/*
 * Settings › Reminders: the timeline is the editor (DECISIONS §7b; prototype reminders/index.html). One axis in days around the worked
 * example's ASU deadline, one handle per stage. Drag a handle, or focus it and use the arrow keys (±1 day; the club deadline moves by
 * working days and skips weekends), or type in the list below: both views draw the same values, and handles cannot cross. Click a stage
 * name on the axis, or its switch in the list, to turn the stage off. The recovery plan (with "Suggest a cover", §11.13) is fixed two
 * days after Overdue and follows the check-in switch. Each officer's own extra days stay in My preferences (§9), not here.
 * Positions come from the values alone (a day is at least DAY_MIN px wide and the box scrolls sideways), so nothing is measured.
 */

const STAGE: Record<TimelineKey, { label: string; switchLabel: string; unit: (n: number) => string }> = {
  start: { label: "Start reminder", switchLabel: "Send the start reminder", unit: n => `${days(n)} before the club deadline` },
  nudge: { label: "Nudge", switchLabel: "Send the nudge if there is no reply", unit: n => `${days(n)} before the club deadline` },
  club: { label: "Club deadline", switchLabel: "Send a reminder on the club deadline", unit: n => `${n === 1 ? "working day" : "working days"} before the ASU deadline` },
  check: { label: "Check-in", switchLabel: "Check in if the owner is quiet", unit: n => `${days(n)} after the club deadline` },
  over: { label: "Overdue", switchLabel: "Send the overdue reminder", unit: n => `${days(n)} after the club deadline` },
}
const days = (n: number) => n === 1 ? "day" : "days"
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`
const weekday = (d: string) => fromISO(d).getDay()
const weekend = (d: string) => weekday(d) === 0 || weekday(d) === 6

/** A day column is at least this wide; labels are packed for this width, so a wider box only adds room. */
const DAY_MIN = 36
/** Rough label width in px (the prototype's estimate), for packing labels into rows without measuring. */
const labelWidth = (text: string, extra = 0) => text.length * 6.6 + 18 + extra

/** The shown span: two days before the start reminder to two after the later of recovery and the ASU deadline. */
function span(v: TimelineValues) {
  const d = timelineDates(v), last = d.recovery > TIMELINE_EXAMPLE.asu ? d.recovery : TIMELINE_EXAMPLE.asu
  const from = addDays(d.start, -2)
  return { from, n: daysBetween(from, last) + 3 }
}

export function ReminderTimelineEditor({ value, mode, readOnly, onChange }: {
  value: TimelineValues
  mode: ReminderMode
  readOnly: boolean
  /** `now`: save at once (a drag ended, an arrow key, a switch); otherwise after the usual pause (typing). */
  onChange: (next: TimelineValues, now: boolean) => void
}) {
  const id = useId()
  // While a handle is dragged the span stays as it was at the start, so the day under the pointer does not shift.
  const [drag, setDrag] = useState<{ key: TimelineKey; from: string; n: number; preview: TimelineValues; start: TimelineValues } | null>(null)
  const track = useRef<HTMLDivElement>(null)
  const v = drag?.preview ?? value
  const { from, n } = drag ?? span(v)
  const d = timelineDates(v)
  const x = (day: string) => (daysBetween(from, day) + 0.5) / n * 100
  const live = { ...v.on, recovery: v.on.check }

  // Stage names above the axis, packed into rows so none overlap (in day units at the narrowest width).
  const labels = [...TIMELINE_KEYS.map(k => ({ k, day: d[k], w: labelWidth(STAGE[k].label, 14) })), { k: "asu" as const, day: TIMELINE_EXAMPLE.asu, w: labelWidth("ASU deadline") }, { k: "recovery" as const, day: d.recovery, w: labelWidth("Recovery plan") }]
  const labelRows = packRows(labels.map(l => { const c = daysBetween(from, l.day) + 0.5, half = l.w / DAY_MIN / 2; return { a: c - half, b: c + half } }), 0.15)
  const dateItems = [...TIMELINE_KEYS, "recovery" as const].map(k => ({ k, day: d[k], text: fmtShort(d[k]) }))
  const dateRows = packRows(dateItems.map(t => { const c = daysBetween(from, t.day) + 0.5, half = labelWidth(t.text) / DAY_MIN / 2; return { a: c - half, b: c + half } }), 0.1)

  const dayAt = (clientX: number) => {
    const box = track.current?.getBoundingClientRect()
    if (!box || !box.width) return null
    const i = Math.min(n - 1, Math.max(0, Math.floor((clientX - box.left) / (box.width / n))))
    return addDays(from, i)
  }
  const onPointerDown = (k: TimelineKey) => (e: PointerEvent<HTMLDivElement>) => {
    if (readOnly || e.button) return
    e.preventDefault()
    e.currentTarget.focus()
    e.currentTarget.setPointerCapture?.(e.pointerId)
    const s = span(value)
    setDrag({ key: k, from: s.from, n: s.n, preview: value, start: value })
  }
  const onPointerMove = (k: TimelineKey) => (e: PointerEvent<HTMLDivElement>) => {
    if (!drag || drag.key !== k) return
    const day = dayAt(e.clientX)
    if (!day) return
    const next = moveTimelineTo(drag.preview, k, day)
    if (JSON.stringify(next) !== JSON.stringify(drag.preview)) setDrag({ ...drag, preview: next })
  }
  const endDrag = (k: TimelineKey) => () => {
    if (!drag || drag.key !== k) return
    const next = drag.preview
    setDrag(null)
    if (JSON.stringify(next) !== JSON.stringify(drag.start)) onChange(next, true)
  }
  const onKeyDown = (k: TimelineKey) => (e: KeyboardEvent<HTMLDivElement>) => {
    if (readOnly) return
    const dir = ({ ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 } as const)[e.key as "ArrowLeft"]
    if (!dir) return
    e.preventDefault()
    const next = stepTimeline(value, k, dir)
    if (JSON.stringify(next) !== JSON.stringify(value)) onChange(next, true)
  }

  const axisTop = labelRows.count * 40 + 8
  const datesTop = axisTop + 44
  const height = datesTop + dateRows.count * 22 + 8
  const ticks = Array.from({ length: n }, (_, i) => addDays(from, i))

  return <div className="rt-scroll" role="group" aria-labelledby={`${id}-cap`}>
    <p className="sr-only" id={`${id}-cap`}>Reminder timeline for the example task</p>
    <div className="rt" ref={track} data-testid="reminder-timeline" style={{ "--rt-days": n, height } as CSSProperties}>
      {ticks.map((day, i) => <div key={day} className={`rt-day${weekend(day) ? " rt-we" : ""}`} style={{ left: `${(i + 0.5) / n * 100}%` }} aria-hidden="true">
        <i>{i === 0 || fromISO(day).getDate() === 1 ? fromISO(day).toLocaleDateString("en-US", { month: "short" }) : ""}</i>
        {fromISO(day).toLocaleDateString("en-US", { weekday: "short" })}<b>{fromISO(day).getDate()}</b>
      </div>)}
      {ticks.map((day, i) => weekend(day) ? <div key={`we-${day}`} className="rt-col" style={{ left: `${i / n * 100}%`, width: `${100 / n}%` }} aria-hidden="true" /> : null)}
      <div className="rt-asu" style={{ left: `${x(TIMELINE_EXAMPLE.asu)}%` }} aria-hidden="true" />
      {labels.map((l, i) => {
        const top = 48 + labelRows.rows[i] * 40
        const stem = <div key={`stem-${l.k}`} className="rt-stem" style={{ left: `${x(l.day)}%`, top: top + 32, height: Math.max(0, axisTop + 20 - top - 32) }} aria-hidden="true" />
        if (l.k === "asu") return [stem, <span key="asu" className="rt-lbl rt-lbl-asu" style={{ left: `${x(l.day)}%`, top }}>ASU deadline</span>]
        if (l.k === "recovery") return [stem, <span key="recovery" className={`rt-lbl rt-lbl-fixed${live.recovery ? "" : " off"}`} style={{ left: `${x(l.day)}%`, top }}>Recovery plan</span>]
        const k = l.k
        return [stem, <button key={k} type="button" className="rt-lbl" style={{ left: `${x(l.day)}%`, top }} aria-pressed={v.on[k]} aria-label={STAGE[k].switchLabel}
          data-testid={`timeline-stage-${k}`} disabled={readOnly} onClick={() => onChange(toggleStage(value, k), true)}>{STAGE[k].label}</button>]
      })}
      <div className="rt-axis" style={{ top: axisTop }}>
        <div className="rt-line" aria-hidden="true" />
        <div className="rt-track" style={{ left: `${x(d.start)}%`, width: `${x(d.club) - x(d.start)}%` }} aria-hidden="true" />
        {ticks.map(day => <div key={`tk-${day}`} className="rt-tick" style={{ left: `${x(day)}%` }} aria-hidden="true" />)}
        <div className={`rt-fixed${live.recovery ? "" : " off"}`} style={{ left: `${x(d.recovery)}%` }} aria-hidden="true" />
        {TIMELINE_KEYS.map(k => {
          const [min, max] = timelineLimits(v, k), now = timelineValue(v, k), back = countsBack(k)
          return <div key={k} role="slider" tabIndex={0} className={`rt-handle rt-${k}${v.on[k] ? "" : " off"}${drag?.key === k ? " dragging" : ""}`} style={{ left: `${x(d[k])}%` }}
            aria-label={STAGE[k].label} aria-disabled={readOnly || undefined} aria-orientation="horizontal"
            aria-valuemin={back ? -max : min} aria-valuemax={back ? -min : max} aria-valuenow={back ? -now : now}
            aria-valuetext={`${fmtLong(d[k])}, ${now} ${STAGE[k].unit(now)}${v.on[k] ? "" : ", off"}`}
            data-testid={`timeline-handle-${k}`}
            onPointerDown={onPointerDown(k)} onPointerMove={onPointerMove(k)} onPointerUp={endDrag(k)} onPointerCancel={endDrag(k)} onKeyDown={onKeyDown(k)} />
        })}
      </div>
      {dateItems.map((t, i) => <span key={`dt-${t.k}`} className={`rt-date${live[t.k] ? "" : " off"}${t.day > TIMELINE_EXAMPLE.asu ? " late" : ""}`}
        style={{ left: `${x(t.day)}%`, top: datesTop + dateRows.rows[i] * 22 }} data-testid={`timeline-date-${t.k}`}>{t.text}</span>)}
    </div>
    <p className="sr-only">{mode === "auto_email" ? "Reminders go out automatically." : "You review each reminder before Platypus sends it."} Recovery comes {plural(RECOVERY_AFTER_OVERDUE_DAYS, "day")} after Overdue.</p>
  </div>
}

/** The stage's unit after its number, for the list. */
export const stageUnit = (k: TimelineKey, n: number) => STAGE[k].unit(n)
export const stageLabel = (k: TimelineKey) => STAGE[k].label
export const stageSwitchLabel = (k: TimelineKey) => STAGE[k].switchLabel
