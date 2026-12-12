import { useRef, useState, type CSSProperties, type PointerEvent } from "react"
import { addDays, daysBetween, fromISO, onOrAfterWeekday } from "../../lib/dates"
import { MAX_REMINDER_OFFSET, REMINDER_ANCHORS, weekday, type datedReminderRules, type ReminderDates } from "../../reminders/timing"
import type { ReminderRule } from "../../data/types"
import "../../styles/st-03-reminder-timeline.css"

type Drag = { id: string; offset: number; origin: number; pointerId: number }
const shiftOffset = (rule: ReminderRule, delta: number) => Math.max(1, Math.min(MAX_REMINDER_OFFSET, rule.days + (rule.anchor === "before_due" ? -delta : delta)))

export function ReminderRuleTimeline({ dates, resolved, labels, changeOffset, readOnly, selected, onSelect }: {
  dates: ReminderDates; resolved: ReturnType<typeof datedReminderRules>; labels: Map<string, string>
  changeOffset: (id: string, offset: number) => void; readOnly: boolean
  selected?: string | null; onSelect: (id: string) => void
}) {
  const [drag, setDrag] = useState<Drag | null>(null)
  const gesture = useRef<Drag | null>(null)
  const moved = useRef(false)
  const axis = useRef<HTMLDivElement>(null)
  const due = dates.due!
  const relevant = [dates.created ?? due, due, ...resolved.map(item => item.day)].sort()
  const first = addDays(relevant[0], -((fromISO(relevant[0]).getDay() + 6) % 7))
  const last = onOrAfterWeekday(relevant.at(-1)!, 0)
  const count = daysBetween(first, last) + 1
  const dateIndex = (day: string) => daysBetween(first, day)
  const editable = (rule: ReminderRule) => !readOnly && (rule.anchor === "before_due" || rule.anchor === "overdue")
  const move = (event: PointerEvent<HTMLButtonElement>, rule: ReminderRule) => {
    const active = gesture.current
    if (!active || active.id !== rule.id || !axis.current) return
    const distance = event.clientX - active.origin
    if (Math.abs(distance) < 7 && !moved.current) return
    moved.current = true
    const dayDelta = Math.round(distance * count / axis.current.getBoundingClientRect().width)
    const next = { ...active, offset: shiftOffset(rule, dayDelta) }
    gesture.current = next
    setDrag(next)
  }
  const byDay = new Map<string, number>()
  const points = resolved.map(({ rule, day }, i) => {
    const visible = drag?.id === rule.id ? addDays(due, rule.anchor === "before_due" ? -drag.offset : drag.offset) : day
    const stack = byDay.get(visible) ?? 0
    byDay.set(visible, stack + 1)
    return { rule, day: visible, ordinal: i + 1, stack }
  })
  const stackCount = Math.max(1, ...byDay.values())
  const days = new Set(resolved.map(item => item.day))
  const before = [...days].filter(day => day < due).length
  const after = [...days].filter(day => day > due).length
  const emails = (n: number) => `${n} ${n === 1 ? "email" : "emails"}`
  return <>
    <div className="rr-counts" role="group" aria-label="Example email count">
      <span><strong>{emails(before)}</strong> before due</span>
      <span><strong>{emails(days.has(due) ? 1 : 0)}</strong> on due date</span>
      <span><strong>{emails(after)}</strong> after due</span>
    </div>
    <div className="rr-scroll" data-testid="reminder-timeline">
      <div className="rr-axis" ref={axis} style={{ "--rr-columns": count, "--rr-stacks": stackCount } as CSSProperties}>
        <div className="rr-track" aria-hidden="true" />
        <div className="rr-due-line" aria-hidden="true" style={{ "--rr-column": dateIndex(due) + 1 } as CSSProperties} />
        {points.map(({ rule, day, ordinal, stack }) => {
          const column = Math.max(1, Math.min(count, dateIndex(day) + 1))
          const label = `${ordinal}. ${labels.get(rule.id)} · ${weekday(day)} · ${REMINDER_ANCHORS[rule.anchor]}`
          return <div key={rule.id} className="rr-node" style={{ "--rr-column": column, "--rr-row": stackCount - stack } as CSSProperties}>
            <button className={`rr-dot${editable(rule) ? " rr-dot-adjustable" : ""}`} type="button" aria-label={label} title={label}
              aria-pressed={rule.id === selected}
              onClick={event => { if (!moved.current || event.detail === 0) onSelect(rule.id); moved.current = false }}
              onPointerDown={event => {
                moved.current = false
                if (event.button !== 0 || !editable(rule)) return
                const next = { id: rule.id, offset: rule.days, origin: event.clientX, pointerId: event.pointerId }
                gesture.current = next
                event.currentTarget.setPointerCapture(event.pointerId)
              }}
              onPointerMove={event => move(event, rule)}
              onPointerUp={() => {
                const active = gesture.current
                if (active && active.offset !== rule.days) changeOffset(rule.id, active.offset)
                gesture.current = null
                setDrag(null)
              }}
              onPointerCancel={() => { gesture.current = null; setDrag(null); moved.current = false }}
              onKeyDown={event => {
                if (!editable(rule) || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return
                event.preventDefault()
                changeOffset(rule.id, shiftOffset(rule, event.key === "ArrowRight" ? 1 : -1))
              }}>{ordinal}</button>
          </div>
        })}
        {Array.from({ length: count }, (_, i) => {
          const day = addDays(first, i)
          return <span key={day} className={`rr-day${day === due ? " rr-day-due" : ""}`}
            style={{ "--rr-column": i + 1 } as CSSProperties}>
            {weekday(day)}
            {day === due ? <strong>Due date</strong> : i % 7 === 0 && count > 7 ? <small>Week {i / 7 + 1}</small> : null}
          </span>
        })}
      </div>
    </div>
  </>
}
