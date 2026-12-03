import { useEffect, useRef, useState, type FormEvent } from "react"
import { REMINDER_MODE_COPY, REMINDER_MODES, isReminderMode } from "../../data/reminderMode"
import { CLUB_BUFFER_RANGE, FOLLOWUP_DAY_RANGE, REMINDER_CAP_RANGE, TASK_DUE_CHOICES } from "../../data/settingsDefaults"
import { readPilotClubRules, type LoadedClubRules, type PilotClubRules } from "../../data/pilotClubRules"
import { SettingsGroup, SettingsSection } from "./SettingsSection"

const FOLLOW_UPS = [["presidentDay", "Private check day"], ["reassignDay", "Temporary owner day"], ["retroDay", "Recovery day"]] as const
const numberField = (value: string) => value === "" ? Number.NaN : Number(value)
const showNumber = (value: number) => Number.isFinite(value) ? value : ""

export function PilotReminderSettings({ load, save }: {
  load: (signal: AbortSignal) => Promise<LoadedClubRules>
  save: (rules: PilotClubRules, expectedVersion: number, signal: AbortSignal) => Promise<LoadedClubRules>
}) {
  const [stored, setStored] = useState<LoadedClubRules | null>(null)
  const [draft, setDraft] = useState<PilotClubRules | null>(null)
  const [reloadCount, setReloadCount] = useState(0)
  const [pending, setPending] = useState(false)
  const [conflict, setConflict] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const write = useRef<AbortController | null>(null)

  function applyRules(result: LoadedClubRules) {
    const rules = readPilotClubRules(result.rules)
    if (!rules || typeof result.canEdit !== "boolean") throw new Error("Could not read the club rules.")
    setStored(result)
    setDraft(rules)
  }

  useEffect(() => {
    const read = new AbortController()
    void load(read.signal).then(result => {
      if (!read.signal.aborted) applyRules(result)
    }).catch(failure => {
      if (!read.signal.aborted) setError(failure instanceof Error ? failure.message : "Could not load the club rules.")
    })
    return () => read.abort()
  }, [load, reloadCount])

  useEffect(() => () => write.current?.abort(), [])

  function reload() {
    setStored(null)
    setDraft(null)
    setConflict(false)
    setError("")
    setNotice("")
    setReloadCount(count => count + 1)
  }

  function edit(changes: Partial<PilotClubRules>) {
    setDraft(current => current && { ...current, ...changes })
    setNotice("")
    setError("")
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!stored?.canEdit || write.current || conflict) return
    const rules = readPilotClubRules(draft)
    if (!rules) { setError("Check the limits. Follow-up days must increase."); return }
    const request = new AbortController()
    write.current = request
    setPending(true)
    setError("")
    setNotice("")
    try {
      const result = await save(rules, stored.rules.version, request.signal)
      if (request.signal.aborted) return
      applyRules(result)
      setNotice("Club rules saved.")
    } catch (failure) {
      if (request.signal.aborted) return
      if (failure instanceof Error && "status" in failure && failure.status === 409) setConflict(true)
      setError(failure instanceof Error ? failure.message : "Could not confirm the save.")
    } finally {
      if (!request.signal.aborted) { write.current = null; setPending(false) }
    }
  }

  return <SettingsSection title="Club reminders & deadlines" intro="Email delivery is disabled for this pilot." readOnly={stored && !stored.canEdit ? "Managed by the club president or vice president." : undefined}>
    {draft && stored ? <form className="form-stack" onSubmit={submit}>
      <SettingsGroup title="Reminders and deadlines">
        <div className="st-fields">
          <label className="st-field">Reminder mode<select value={draft.reminderMode ?? ""} disabled={pending || conflict} onChange={event => edit({ reminderMode: isReminderMode(event.target.value) ? event.target.value : null })}>
            <option value="">No mode selected</option>
            {REMINDER_MODES.map(mode => <option value={mode} key={mode}>{REMINDER_MODE_COPY.options[mode].title}</option>)}
          </select></label>
          <label className="st-field">Days early<input type="number" className="st-num" required {...CLUB_BUFFER_RANGE} value={showNumber(draft.clubBufferBusinessDays)} disabled={pending || conflict} onChange={event => edit({ clubBufferBusinessDays: numberField(event.target.value) })} /></label>
          <label className="st-field">Usual task length<select className="st-num" value={draft.taskDueDays} disabled={pending || conflict} onChange={event => edit({ taskDueDays: Number(event.target.value) })}>
            {TASK_DUE_CHOICES.map(days => <option key={days} value={days}>{days} days</option>)}
          </select></label>
        </div>
      </SettingsGroup>
      <SettingsGroup title="Follow-ups">
        <div className="st-fields">
          <label className="st-field">Reminder limit per task<input type="number" className="st-num" required {...REMINDER_CAP_RANGE} value={showNumber(draft.maxRemindersPerTask)} disabled={pending || conflict} onChange={event => edit({ maxRemindersPerTask: numberField(event.target.value) })} /></label>
          {FOLLOW_UPS.map(([key, label]) => <label className="st-field" key={key}>{label}<input type="number" className="st-num" required {...FOLLOWUP_DAY_RANGE} value={showNumber(draft.silenceProtocol[key])} disabled={pending || conflict} onChange={event => edit({ silenceProtocol: { ...draft.silenceProtocol, [key]: numberField(event.target.value) } })} /></label>)}
        </div>
      </SettingsGroup>
      {stored.canEdit && <div className="action-row">
        <button className="btn btn-primary" disabled={pending || conflict || JSON.stringify(readPilotClubRules(stored.rules)) === JSON.stringify(draft)}>{pending ? "Saving club rules…" : "Save club rules"}</button>
        {conflict && <button type="button" className="btn" onClick={reload}>Load latest club rules</button>}
      </div>}
    </form> : error ? <button type="button" className="btn" onClick={reload}>Retry club rules</button> : <p role="status">Loading club rules…</p>}
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
  </SettingsSection>
}
