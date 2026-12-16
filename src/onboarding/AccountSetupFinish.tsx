import { useState } from "react"
import { MyAvailability } from "../components/MyAvailability"
import { hasAccountAvailability } from "../data/accountAvailability"
import { useStore } from "../data/store"
import type { Person } from "../data/types"
import { defaultReminderRules } from "../reminders/timing"
import { PRIVACY_PATH, PRIVACY_POLICY_VERSION } from "../server/client/consent"
import { useAutomaticReminderEmail } from "../server/session"

interface AccountSetupFinishProps {
  person: Person
  profile?: Pick<Person, "name" | "remindAt">
  onBack?: () => void
  onComplete: () => void
}

export function AccountSetupFinish({ person, profile, onBack, onComplete }: AccountSetupFinishProps) {
  const { state, confirmSave } = useStore()
  const founder = person.accountSetup === "founder"
  // F-01: a new club starts in automatic mode only where this site really emails it; otherwise officers review and send.
  const automatic = useAutomaticReminderEmail()
  const savedCount = state.org.settings.reminderRules?.length ?? 3
  const [count, setCount] = useState(savedCount >= 1 && savedCount <= 3 ? savedCount : 3)
  const [time, setTime] = useState(profile?.remindAt ?? person.remindAt)
  const [agreed, setAgreed] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const available = hasAccountAvailability(person)
  const canSave = available && agreed && Boolean(person.accountEmail) && !saving
  const save = async () => {
    if (!canSave) return
    setSaving(true)
    setError("")
    try {
      if (founder) {
        const rules = await confirmSave({ type: "saveClubRules", rules: { reminderMode: automatic ? "auto_email" : "review_then_auto", reminderRules: defaultReminderRules(count) } })
        if (!rules.ok) { setError(rules.message); return }
      }
      const result = await confirmSave({ type: "saveProfile", personId: person.id, fieldsOnly: true,
        patch: { ...(profile ? { name: profile.name } : {}), remindAt: time, channels: ["email"] },
        acceptedPolicyVersion: PRIVACY_POLICY_VERSION })
      if (!result.ok) { setError(result.message); return }
      onComplete()
    } catch {
      setError("Setup was not saved. Check your connection and try again.")
    } finally {
      setSaving(false)
    }
  }
  return <div className="ob-m-page">
    <section className="ob-card ob-m-card">
      <h1>Set your meeting availability</h1>
      <p>Select the times you can usually meet. Platypus uses your availability to help your team find a meeting time.</p>
      <MyAvailability startEditing />
      {founder && <>
        <p>{automatic
          ? "Platypus automatically emails members about their assigned tasks. You can update these rules in Settings → Reminders."
          : "Officers send task reminders from Today. You can update these rules in Settings → Reminders."}</p>
        <label className="field">How many reminders should each task have?
          <select value={count} onChange={event => setCount(Number(event.target.value))}>
            <option value={1}>1 · When assigned</option>
            <option value={2}>2 · When assigned and on the due date</option>
            <option value={3}>3 · When assigned, when it’s time to start, and on the due date</option>
          </select>
        </label>
        <label className="field">When would you like your reminder emails?
          <select value={time} onChange={event => setTime(event.target.value === "evening" ? "evening" : "morning")}>
            <option value="morning">Morning</option><option value="evening">Evening</option>
          </select>
        </label>
      </>}
      <label className="server-agree">
        <input type="checkbox" checked={agreed} onChange={event => setAgreed(event.target.checked)} />
        <span>I agree to the <a href={PRIVACY_PATH} target="_blank" rel="noopener">Privacy Policy</a> and authorize Platypus
          to use my information as described there and send periodic task reminders to my verified email address.</span>
      </label>
      {error && <p className="ob-m-error" role="alert">{error}</p>}
      <div className="ob-actions">
        {onBack && <button type="button" className="btn" disabled={saving} onClick={onBack}>Back</button>}
        <button type="button" className="btn btn-primary" disabled={!canSave} onClick={() => void save()}>{saving ? "Saving…" : "Finish setup"}</button>
      </div>
    </section>
  </div>
}
