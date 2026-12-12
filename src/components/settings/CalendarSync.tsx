import { useEffect, useState } from "react"
import { useStore, useViewer } from "../../data/store"
import { mondayOf } from "../../engine/team"
import { addDays, fmtShort } from "../../lib/dates"
import { calendarProvider } from "../../lib/calendarLink"
import { SYNC_DAYS, busyKeys, looksLikeCalendarLink, readBusyTimes, saveCalendarLink } from "../../lib/calendarSync"

type Status = { text: string; ok: boolean; undo?: () => void } | null

/** "calendar.google.com/…/basic.ics": enough to recognise the link without showing its secret part. */
function shortLink(raw: string): string {
  try {
    const url = new URL(raw.trim().replace(/^webcals?:/i, "https:"))
    return `${url.hostname}/…/${url.pathname.split("/").filter(Boolean).pop() ?? ""}`
  } catch { return raw }
}

/**
 * Settings → My preferences → Calendar sync (calendar option C, Juanxi 2026-12-01). Always open near the top of My preferences, with
 * its status and the Connect button in view (DECISIONS.md §9c). The officer connects their own Google or iCloud calendar link; "Mark
 * busy times" then turns the half-hours they are busy there into "not free" for Meeting time over the next four weeks, with Undo.
 * The link is kept on the person (saveCalendarLink), so in server mode it follows the account (REVIEW.md §7). A connected calendar is
 * the "done" state of the My preferences step in Start here.
 */
export default function CalendarSync({ disabled = false }: { disabled?: boolean }) {
  const { state, trySave } = useStore()
  const { person } = useViewer()
  const saved = person.calendarLink ?? ""
  const [draft, setDraft] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [status, setStatus] = useState<Status>(null)
  const provider = calendarProvider(saved)
  // A change from elsewhere (another tab, the server) clears what this card said about the old link.
  useEffect(() => { setError("") }, [saved])

  const keep = (link: string): boolean => {
    const result = trySave({ type: "saveCalendarLink", personId: person.id, link })
    if (!result.ok) { setError(result.message); return false }
    // The link now lives with the person; a copy an earlier build kept in this browser goes.
    saveCalendarLink(person.id, "")
    return true
  }
  const connect = () => {
    const link = draft.trim()
    if (!looksLikeCalendarLink(link)) { setError("Use a Google secret iCal address or an iCloud link."); return }
    if (keep(link)) { setDraft(""); setError(""); setStatus(null) }
  }
  const disconnect = () => {
    const was = saved
    if (keep("")) setStatus({ text: "Calendar disconnected.", ok: true, undo: () => { if (keep(was)) setStatus(null) } })
  }
  const undoMarks = (before: Record<string, boolean>) => {
    const result = trySave({ type: "saveAvailability", personId: person.id, overrides: before })
    setStatus(result.ok ? { text: "Undone.", ok: true } : { text: result.message, ok: false, undo: () => undoMarks(before) })
  }
  const mark = async () => {
    if (!provider) return
    setBusy(true); setStatus(null)
    const from = mondayOf(state.today)
    try {
      const keys = busyKeys(await readBusyTimes(saved, from, SYNC_DAYS), from, SYNC_DAYS)
      const before = { ...(person.availabilityOverrides ?? {}) }
      const range = `${fmtShort(from)} to ${fmtShort(addDays(from, SYNC_DAYS - 1))}`
      if (!keys.length) { setStatus({ text: `No busy times in your calendar from ${range}.`, ok: true }); return }
      const overrides = { ...before }
      for (const k of keys) overrides[k] = false
      // Report what really happened: a refused or failed save never reads as marked.
      const result = trySave({ type: "saveAvailability", personId: person.id, overrides })
      setStatus(result.ok ? { text: `Marked ${keys.length} busy half-hours as not free, ${range}.`, ok: true, undo: () => undoMarks(before) } : { text: result.message, ok: false })
    } catch (e) {
      setStatus({ text: e instanceof Error && e.message ? e.message : "Could not read that calendar.", ok: false })
    } finally { setBusy(false) }
  }

  return <fieldset className="st-group st-calendar" disabled={disabled} aria-label="Calendar sync" data-testid="calendar-sync" data-connected={provider ? "true" : "false"}>
    <div className="st-calendar-top">
      <h3 className="st-subhead">Calendar sync</h3>
      <span className={`st-state ${provider ? "ok" : "warn"}`} data-testid="calendar-state">{provider ? `Connected · ${provider}` : "Not connected"}</span>
    </div>
    {provider
      ? <div className="st-calendar-row">
        <span className="st-calendar-link">{shortLink(saved)}</span>
        <div className="action-row">
          <button type="button" className="btn" disabled={busy} onClick={mark}>{busy ? "Reading…" : "Mark busy times"}</button>
          <button type="button" className="btn btn-quiet" disabled={busy} onClick={disconnect}>Disconnect</button>
        </div>
      </div>
      : <>
        <div className="st-calendar-row">
          <label>Calendar link<input value={draft} onChange={e => { setDraft(e.target.value); setError("") }} onKeyDown={e => { if (e.key === "Enter") connect() }} autoComplete="off" spellCheck={false} placeholder="https://calendar.google.com/calendar/ical/…" /></label>
          <button type="button" className="btn btn-primary" onClick={connect}>Connect calendar</button>
        </div>
        <p className="st-line">Paste your Google Calendar secret iCal address or an iCloud link. Meeting time then counts your busy hours as not free.</p>
      </>}
    {error && <p role="alert" className="save-status err">{error}</p>}
    {status && <p role="status" className={`save-status ${status.ok ? "ok" : "err"}`}>{status.text}{status.undo && <button type="button" className="link" onClick={status.undo}>Undo</button>}</p>}
    <p className="st-note">Others see only that a time is taken, never what it is. Only you see the link; anyone with it can read your calendar.</p>
  </fieldset>
}
