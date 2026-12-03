import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react"
import { useStore } from "../../data/store"
import { can } from "../../data/capabilities"
import type { HandoverReading } from "../../data/types"
import { handoverReadingList, nextClubReadingId } from "../../data/learning/readingList"
import { isHttpsUrl, READING_TITLE_MAX, READING_URL_MAX, READING_WHY_MAX, READINGS_MAX } from "../../data/learning/readings"
import "../../styles/hr-01-handover-readings.css"
import { sameJson } from "../../lib/sameJson"

/**
 * Settings → Onboarding → Handover readings (Juanxi 2026-11-30): the list the next officer opens and reads in the handover's step 2
 * (and in Rules → Study). A lead (the president or the VP) adds, edits, removes and reorders links, for example the club's website
 * or its own handoff document, or restores the six school documents. Each change saves at once through the store's validated
 * `saveHandoverReadings`; a row's Edit form saves on Save. Undo walks back the last 30 saved versions made here, like the onboarding
 * checklist. When the saved list changes from outside (Reset demo, an import), the editor takes it and clears its Undo history.
 * The sub-group opens from its heading and starts closed for a lead (one line: how many documents), so the onboarding checklist
 * under it, whose frozen-header frame is sized to the screen, keeps its place.
 * Club text never reaches the research log: rows and buttons carry fixed `data-log-name`s, and links `data-log-href="omit"`.
 * Loaded lazily inside the Settings chunk (entry budget).
 */

const UNDO_LIMIT = 30
type Saved = HandoverReading[] | null
/** The row being edited: an existing reading (by id), or a new club link at the end. */
interface Editing { id: string; isNew: boolean; title: string; url: string; why: string; error: string | null }

const plain = (list: readonly HandoverReading[]): HandoverReading[] => list.map(({ id, title, url, why, kind }) => ({ id, title, url, ...(why ? { why } : {}), kind }))
const rowId = (id: string, part: string) => `hr-${part}-${id}`

export default function HandoverReadings() {
  const { state, tryDispatch, getState, saveProblem } = useStore()
  const raw = state.org.handoverReadings
  const list = plain(handoverReadingList(state))
  const [undoStack, setUndoStack] = useState<Saved[]>([])
  const [status, setStatus] = useState<{ text: string; failed?: boolean } | null>(null)
  const [editing, setEditing] = useState<Editing | null>(null)
  // Someone who cannot edit (Settings is read-only for them, its buttons disabled) sees the list open, since its toggle is disabled too.
  const [open, setOpen] = useState(() => !can(state, "onboarding.edit"))
  const base = useRef<unknown>(raw)
  const focusNext = useRef<string | null>(null)
  const [, setTick] = useState(0)

  // Reset demo or an import replaced the list: show it as it is now, with no Undo history and no open form.
  useEffect(() => {
    if (raw === base.current) return
    base.current = raw
    setUndoStack([]); setEditing(null); setStatus(null)
  }, [raw])
  useEffect(() => {
    const id = focusNext.current
    if (!id) return
    focusNext.current = null
    document.getElementById(id)?.focus()
  })
  const focusLater = (id: string) => { focusNext.current = id; setTick(n => n + 1) }

  /** Saves `next` (null: the school documents); a version that changed the store goes on the Undo stack. */
  const save = (next: Saved, focus?: string): boolean => {
    const before = getState().org.handoverReadings ?? null
    if (!tryDispatch({ type: "saveHandoverReadings", readings: next })) {
      if (saveProblem()) setStatus({ text: "Saving failed. Nothing was changed.", failed: true })
      return false
    }
    base.current = getState().org.handoverReadings
    setUndoStack(s => [...s, before ? plain(before) : null].slice(-UNDO_LIMIT))
    setStatus({ text: "Saved." })
    if (focus) focusLater(focus)
    return true
  }
  const undo = () => {
    const prev = undoStack[undoStack.length - 1]
    if (prev === undefined) return
    if (!tryDispatch({ type: "saveHandoverReadings", readings: prev })) { if (saveProblem()) setStatus({ text: "Saving failed. Nothing was changed.", failed: true }); return }
    base.current = getState().org.handoverReadings
    setUndoStack(undoStack.slice(0, -1)); setEditing(null)
    setStatus({ text: "Undid the last change." })
    focusLater("hr-add")
  }

  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir
    if (j < 0 || j >= list.length) return
    const next = [...list]
    ;[next[i], next[j]] = [next[j], next[i]]
    // Focus stays on the same button of the moved row, or on its other move button once it reaches an end.
    const end = j === 0 || j === list.length - 1
    save(next, rowId(list[i].id, end ? (dir < 0 ? "down" : "up") : dir < 0 ? "up" : "down"))
  }
  const remove = (i: number) => {
    if (list.length <= 1) return
    const next = list.filter((_, k) => k !== i)
    save(next, next[Math.min(i, next.length - 1)] ? rowId(next[Math.min(i, next.length - 1)].id, "edit") : "hr-add")
  }
  const startEdit = (r: HandoverReading) => { setStatus(null); setEditing({ id: r.id, isNew: false, title: r.title, url: r.url, why: r.why ?? "", error: null }); focusLater("hr-f-title") }
  const startAdd = () => {
    if (list.length >= READINGS_MAX) return
    setStatus(null)
    setEditing({ id: nextClubReadingId(getState(), list, undoStack), isNew: true, title: "", url: "https://", why: "", error: null })
    focusLater("hr-f-title")
  }
  const cancel = () => {
    const e = editing
    setEditing(null)
    focusLater(e && !e.isNew ? rowId(e.id, "edit") : "hr-add")
  }
  const submit = (ev: FormEvent) => {
    ev.preventDefault()
    const e = editing
    if (!e) return
    const title = e.title.replace(/\s+/g, " ").trim(), url = e.url.trim(), why = e.why.replace(/\s+/g, " ").trim()
    const error = !title ? "Add a title." : !isHttpsUrl(url) ? "Use a full link that starts with https://." : null
    if (error) { setEditing({ ...e, error }); focusLater(!title ? "hr-f-title" : "hr-f-url"); return }
    const kind = e.isNew ? "club" as const : list.find(r => r.id === e.id)?.kind ?? "club"
    const item: HandoverReading = { id: e.id, title, url, ...(why ? { why } : {}), kind }
    const next = e.isNew ? [...list, item] : list.map(r => r.id === e.id ? item : r)
    // Nothing changed: just close the form.
    if (sameJson(next, list) && raw) { setEditing(null); focusLater(rowId(e.id, "edit")); return }
    if (save(next, rowId(e.id, "edit"))) setEditing(null)
  }
  const restore = () => { setEditing(null); save(null, "hr-add") }
  const formKey = (ev: KeyboardEvent) => { if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); cancel() } }

  // noValidate: the form's own one-line messages (and focus on the field) replace the browser's bubbles, the same on every browser.
  const form = (e: Editing) => <form className="hr-form" noValidate onSubmit={submit} onKeyDown={formKey} aria-label={e.isNew ? "Add a link" : "Edit reading"} data-testid="handover-reading-form">
    <label className="field"><span>Title</span><input id="hr-f-title" value={e.title} maxLength={READING_TITLE_MAX} required aria-invalid={e.error === "Add a title." || undefined}
      aria-describedby={e.error ? "hr-f-error" : undefined} onChange={x => setEditing({ ...e, title: x.target.value, error: null })} /></label>
    <label className="field"><span>Link</span><input id="hr-f-url" type="url" inputMode="url" value={e.url} maxLength={READING_URL_MAX} required aria-invalid={(!!e.error && e.error !== "Add a title.") || undefined}
      aria-describedby={e.error ? "hr-f-error" : undefined} onChange={x => setEditing({ ...e, url: x.target.value, error: null })} /></label>
    <label className="field"><span>Why read it (optional)</span><input id="hr-f-why" value={e.why} maxLength={READING_WHY_MAX} onChange={x => setEditing({ ...e, why: x.target.value, error: null })} /></label>
    {e.error && <p id="hr-f-error" className="hr-error" role="alert">{e.error}</p>}
    <div className="action-row">
      <button type="submit" className="btn btn-primary small">{e.isNew ? "Add" : "Save"}</button>
      <button type="button" className="btn btn-quiet small" onClick={cancel}>Cancel</button>
    </div>
  </form>

  const clubCount = list.filter(r => r.kind === "club").length
  const summary = `${list.length} ${list.length === 1 ? "document" : "documents"}${clubCount ? `, ${clubCount} from the club` : raw === undefined ? " from the school" : ""}`
  // A sub-group of Settings › Onboarding & handover (the section's card and heading are SettingsSection's).
  return <section className="st-group form-stack hr-root" aria-labelledby="hr-heading" data-testid="handover-readings">
    {/* Closed by default, one line high: the onboarding checklist below keeps its place on the screen. */}
    <div className="hr-head">
      <h3 id="hr-heading" className="st-subhead"><button type="button" className="hr-toggle" aria-expanded={open} aria-controls="hr-body" onClick={() => { setOpen(o => !o); setEditing(null) }}>
        <svg className="hr-chev" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>Handover readings</button></h3>
      <span className="small muted" data-testid="handover-readings-summary">{summary}</span>
    </div>
    {open && <div id="hr-body" className="form-stack">
    <ol className="hr-list" data-testid="handover-reading-rows">
      {list.map((r, i) => <li key={r.id} className="hr-row" data-testid="handover-reading-row" data-reading-id={r.id}>
        {editing && !editing.isNew && editing.id === r.id ? form(editing) : <>
          <span className="hr-main">
            <a href={r.url} target="_blank" rel="noopener noreferrer" aria-label={`${r.title} (opens in a new tab)`} data-log-name="Handover reading link" data-log-href="omit">{r.title}</a>
            <span className={`tag${r.kind === "club" ? " accent" : ""}`}>{r.kind === "club" ? "Club" : "School"}</span>
            {r.why && <span className="hr-why">{r.why}</span>}
          </span>
          <span className="hr-actions">
            <button type="button" id={rowId(r.id, "up")} className="btn small btn-quiet" aria-label={`Move up: ${r.title}`} data-log-name="Move reading up" disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
            <button type="button" id={rowId(r.id, "down")} className="btn small btn-quiet" aria-label={`Move down: ${r.title}`} data-log-name="Move reading down" disabled={i === list.length - 1} onClick={() => move(i, 1)}>↓</button>
            <button type="button" id={rowId(r.id, "edit")} className="btn small" aria-label={`Edit: ${r.title}`} data-log-name="Edit reading" onClick={() => startEdit(r)}>Edit</button>
            <button type="button" className="btn small" aria-label={`Remove: ${r.title}`} data-log-name="Remove reading" disabled={list.length <= 1} onClick={() => remove(i)}>Remove</button>
          </span>
        </>}
      </li>)}
      {editing?.isNew && <li className="hr-row" data-testid="handover-reading-new">{form(editing)}</li>}
    </ol>
    <div className="action-row hr-toolbar">
      {!editing?.isNew && <button type="button" id="hr-add" className="btn small" disabled={list.length >= READINGS_MAX} onClick={startAdd}>Add a link</button>}
      {raw !== undefined && <button type="button" className="btn small btn-quiet" onClick={restore}>Restore the school documents</button>}
      {status && <p role="status" className={`save-status ${status.failed ? "err" : "ok"}`} data-testid="handover-readings-status">{status.text}
        {!!undoStack.length && !status.failed && <button type="button" className="link" onClick={undo}>Undo</button>}</p>}
    </div>
    </div>}
  </section>
}
