import { useState } from "react"
import { useStore, useViewer } from "../../data/store"
import { mondayOf } from "../../engine/team"
import { addDays, fmtShort } from "../../lib/dates"
import { SYNC_DAYS, busyKeys, looksLikeCalendarLink, readBusyTimes, readCalendarLink, saveCalendarLink } from "../../lib/calendarSync"

/**
 * Settings → My preferences → Calendar sync (calendar option C, Juanxi 2026-12-01; placed in Settings at his request).
 * The officer pastes their own Google or iCloud calendar link; "Mark busy times" turns the half-hours they are busy
 * there into "not free" for Meeting time over the next four weeks, with Undo. Its own chunk, so the entry bundle does
 * not grow.
 */
export default function CalendarSync() {
  const { state, trySave } = useStore()
  const { person } = useViewer()
  const [link, setLink] = useState(() => readCalendarLink(person.id))
  const [saved, setSaved] = useState(link)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<{ text: string; ok: boolean; undo?: Record<string, boolean> } | null>(null)
  const valid = looksLikeCalendarLink(link)

  const keep = (next: string) => {
    const kept = saveCalendarLink(person.id, next)
    setSaved(next)
    setStatus(kept ? null : { text: "This browser could not save the link; it lasts until you reload.", ok: false })
  }
  const mark = async () => {
    if (!valid) return
    if (link !== saved) keep(link)
    setBusy(true); setStatus(null)
    const from = mondayOf(state.today)
    try {
      const keys = busyKeys(await readBusyTimes(link, from, SYNC_DAYS), from, SYNC_DAYS)
      const before = { ...(person.availabilityOverrides ?? {}) }
      const range = `${fmtShort(from)} to ${fmtShort(addDays(from, SYNC_DAYS - 1))}`
      if (!keys.length) { setStatus({ text: `No busy times in your calendar from ${range}.`, ok: true }); return }
      const overrides = { ...before }
      for (const k of keys) overrides[k] = false
      // Report what really happened: a refused or failed save never reads as marked.
      const result = trySave({ type: "saveAvailability", personId: person.id, overrides })
      setStatus(result.ok ? { text: `Marked ${keys.length} busy half-hours as not free, ${range}.`, ok: true, undo: before } : { text: result.message, ok: false })
    } catch (e) {
      setStatus({ text: e instanceof Error && e.message ? e.message : "Could not read that calendar.", ok: false })
    } finally { setBusy(false) }
  }
  const undo = (before: Record<string, boolean>) => {
    const result = trySave({ type: "saveAvailability", personId: person.id, overrides: before })
    setStatus(result.ok ? { text: "Undone.", ok: true } : { text: result.message, ok: false, undo: before })
  }

  return <div className="form-stack" data-testid="calendar-sync">
    <p className="small">Paste your Google Calendar secret iCal address or an iCloud calendar link. Meeting time then counts your busy hours as not free.</p>
    <label>Calendar link<input value={link} onChange={e => setLink(e.target.value)} autoComplete="off" spellCheck={false} placeholder="https://calendar.google.com/calendar/ical/…" /></label>
    {link && !valid && <p role="status" className="save-status err">Use a Google secret iCal address or an iCloud link.</p>}
    <div className="action-row">
      <button type="button" className="btn" disabled={!valid || busy} onClick={mark}>{busy ? "Reading…" : "Mark busy times"}</button>
      {saved && <button type="button" className="btn" onClick={() => { setLink(""); keep("") }}>Remove link</button>}
    </div>
    <p className="small muted">Others see only that a time is taken, never what it is; event details are not kept and nothing goes to AI. The link stays in this browser; anyone with it can read your calendar.</p>
    {status && <p role="status" className={`save-status ${status.ok ? "ok" : "err"}`}>{status.text}{status.undo && <button type="button" className="link" onClick={() => undo(status.undo as Record<string, boolean>)}>Undo</button>}</p>}
  </div>
}
