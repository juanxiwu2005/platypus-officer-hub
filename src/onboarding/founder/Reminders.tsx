import { useId, useState, type CSSProperties } from "react"
import { useStore } from "../../data/store"
import { useServerSession } from "../../server/session"
import { availabilityCopy } from "../availability/copy"
import { onboardingCopy } from "../copy"
import { useFlow } from "../engine/useFlow"
import { fill } from "../member/invitation/choice"
import { remindersCopy as c } from "../reminders/copy"
import { countOf, DEFAULT_REMINDER_COUNT, REMINDER_COUNTS, reminderEmailConsent, setupClubRules, type ReminderCount } from "../reminders/plan"
import { moveForward, SetupScreen } from "./setup/Screen"

const m = onboardingCopy.member
const TIMES: { value: "morning" | "evening"; label: string }[] = [{ value: "morning", label: m.reminders.morning }, { value: "evening", label: m.reminders.evening }]

/**
 * Founder screen after Availability (Juanxi, 2026-12-12): reminders go out by email automatically. The president picks how many reminders
 * each task gets (1 to 3, default 3), their own reminder time and, required, the reminder-email consent the officers give on Invitation.
 * Continue saves the club rules in one saveClubRules (automatic sending and the chosen rules, ../reminders/plan.ts) and then the president's
 * own time and consent (saveProfile with fieldsOnly, like Availability). Nothing is saved before Continue. Ready sends a president who has no
 * consent saved back here. On the server the club is created by a request: until it answers the screen waits, as Availability does.
 */
export function FounderReminders() {
  const { state, trySave } = useStore()
  const flow = useFlow()
  const session = useServerSession()
  const me = state.people.find(p => p.id === state.viewerId)
  const saved = me?.reminderEmailConsent
  const [count, setCount] = useState<ReminderCount>(() => (saved && countOf(state.org.settings.reminderRules)) || DEFAULT_REMINDER_COUNT)
  const [remindAt, setRemindAt] = useState<"morning" | "evening">(saved && me ? me.remindAt : "morning")
  const [agreedAt, setAgreedAt] = useState<string | undefined>(saved?.at)
  const [tried, setTried] = useState(false)
  const [problem, setProblem] = useState("")
  const countId = useId(), timeId = useId(), agreeId = useId()
  if (!flow) return null
  const creating = !!session?.test && session.test.ownPersonId === null
  // On the server the address is the signed-in account's own (not while the president views the club as another member).
  const accountEmail = session && !session.test?.actingAs ? session.email?.trim() || null : null
  const address = (accountEmail ?? me?.email ?? "").trim()
  const ready = !creating && !!me && !!agreedAt
  const next = () => {
    if (!ready || !me || !agreedAt) { setTried(true); return }
    const rules = trySave({ type: "saveClubRules", rules: setupClubRules(count) })
    if (!rules.ok) { setProblem(rules.message); return }
    const consent = saved?.at === agreedAt ? saved : reminderEmailConsent(agreedAt)
    const own = trySave({ type: "saveProfile", personId: me.id, fieldsOnly: true, patch: { remindAt, reminderEmailConsent: consent } })
    if (!own.ok) { setProblem(own.message); return }
    moveForward(flow)
  }
  return <SetupScreen id="ob-reminders" title={c.title} nextBlocked={!ready} onNext={next}>
    <p className="small muted">{c.lead}</p>
    {creating
      ? <p className="small muted" role="status"><span className="spin" aria-hidden="true" />{availabilityCopy.creating}</p>
      : <>
        <div className="ob7-ask">
          <h2 id={countId} className="ob7-ask-h">{c.count}</h2>
          <ul className="ob7-ideas" aria-labelledby={countId} data-testid="reminder-count">
            {REMINDER_COUNTS.map((n, i) => <li key={n} style={{ "--ob7-i": i } as CSSProperties}>
              <button type="button" className="ob7-idea" aria-pressed={count === n} onClick={() => { setCount(n); setProblem("") }}><span>{n}</span> {c.counts[i]}</button>
            </li>)}
          </ul>
        </div>
        <div className="ob7-ask">
          <h2 id={timeId} className="ob7-ask-h">{c.time}</h2>
          <div className="ob-m-seg" role="radiogroup" aria-labelledby={timeId}>
            {TIMES.map(o => <label key={o.value}><input type="radio" name="remindAt" value={o.value} checked={remindAt === o.value} onChange={() => { setRemindAt(o.value); setProblem("") }} /><span>{o.label}</span></label>)}
          </div>
        </div>
        <div className="ob-m-agree-row">
          <input id={agreeId} type="checkbox" checked={!!agreedAt} aria-invalid={(tried && !agreedAt) || undefined} aria-describedby={tried && !agreedAt ? "ob-reminders-required" : undefined}
            onChange={e => { setAgreedAt(e.target.checked ? new Date().toISOString() : undefined); setProblem("") }} data-testid="agree-emails" />
          <label htmlFor={agreeId}>{address ? fill(m.invitation.emails, { email: address }) : m.invitation.emailsNoAddress}</label>
        </div>
      </>}
    {tried && !agreedAt && !creating && <p id="ob-reminders-required" className="ob7-error" role="alert" data-testid="reminders-required">{c.required}</p>}
    {problem && <p className="ob7-error" role="alert" data-testid="reminders-save-failed">{fill(c.saveFailed, { problem })}</p>}
  </SetupScreen>
}
