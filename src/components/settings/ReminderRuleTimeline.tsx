import { useRef, useState, type CSSProperties, type PointerEvent } from "react"
import { addDays, daysBetween, fromISO, onOrAfterWeekday } from "../../lib/dates"
import { MAX_REMINDER_OFFSET, REMINDER_ANCHORS, weekday, type datedReminderRules, type ReminderDates } from "../../reminders/timing"
import type { ReminderRule } from "../../data/types"
import "../../styles/st-03-reminder-timeline.css"

type Drag = { id: string; offset: number; origin: number }
const shiftOffset = (rule: ReminderRule, delta: number) => Math.max(1, Math.min(MAX_REMINDER_OFFSET, rule.days + (rule.anchor === "before_due" ? -delta : delta)))

export function ReminderRuleTimeline({ dates, resolved, labels, changeOffset, readOnly }: {
  dates: ReminderDates; resolved: ReturnType<typeof datedReminderRules>; labels: Map<string, string>
  changeOffset: (id: string, offset: number) => void; readOnly: boolean
}) {
  const [drag, setDrag] = useState<Drag | null>(null)
  const axis = useRef<HTMLDivElement>(null)
  const due = dates.due!
  const relevant = [dates.created ?? due, due, ...resolved.map(item => item.day)].sort()
  const first = addDays(relevant[0], -((fromISO(relevant[0]).getDay() + 6) % 7))
  const last = onOrAfterWeekday(relevant.at(-1)!, 0)
  const count = daysBetween(first, last) + 1
  const dateIndex = (day: string) => daysBetween(first, day)
  const editable = (rule: ReminderRule) => !readOnly && (rule.anchor === "before_due" || rule.anchor === "overdue")
  const move = (event: PointerEvent<HTMLButtonElement>, rule: ReminderRule) => {
    if (!drag || drag.id !== rule.id || !axis.current) return
    const dayDelta = Math.round((event.clientX - drag.origin) * count / axis.current.getBoundingClientRect().width)
    setDrag({ ...drag, offset: shiftOffset(rule, dayDelta) })
  }
  return <div className="rr-scroll" data-testid="reminder-timeline">
    <div className="rr-axis" ref={axis} style={{ "--rr-columns": count } as CSSProperties}>
      {Array.from({ length: count }, (_, i) => {
        const day = addDays(first, i)
        return <span key={day} className="rr-day" style={{ "--rr-column": i + 1, "--rr-row": 1 } as CSSProperties}>{weekday(day)}{i % 7 === 0 && count > 7 && <small>Week {i / 7 + 1}</small>}</span>
      })}
      {resolved.map(({ rule, day }, i) => {
        const active = drag?.id === rule.id ? drag : null
        const preview = active ? addDays(due, rule.anchor === "before_due" ? -active.offset : active.offset) : day
        const column = Math.max(1, Math.min(count, dateIndex(preview) + 1))
        const label = `${i + 1}. ${labels.get(rule.id)} · ${weekday(preview)} · ${REMINDER_ANCHORS[rule.anchor]}`
        return <div key={rule.id} className="rr-node" style={{ "--rr-column": column, "--rr-row": i + 2 } as CSSProperties}>
          {editable(rule) ? <button className="rr-dot" type="button" aria-label={label} title={label}
            onPointerDown={event => {
              if (event.button !== 0) return
              event.currentTarget.setPointerCapture(event.pointerId)
              setDrag({ id: rule.id, offset: rule.days, origin: event.clientX })
            }}
            onPointerMove={event => move(event, rule)}
            onPointerUp={() => { if (active && active.offset !== rule.days) changeOffset(rule.id, active.offset); setDrag(null) }}
            onPointerCancel={() => setDrag(null)}
            onKeyDown={event => {
              if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
              event.preventDefault()
              changeOffset(rule.id, shiftOffset(rule, event.key === "ArrowRight" ? 1 : -1))
            }}>{i + 1}</button>
            : <span className="rr-dot" title={label} aria-label={label}>{i + 1}</span>}
        </div>
      })}
      <div className="rr-deadline" style={{ "--rr-column": dateIndex(due) + 1, "--rr-row": resolved.length + 2 } as CSSProperties}>Due date</div>
    </div>
  </div>
}
