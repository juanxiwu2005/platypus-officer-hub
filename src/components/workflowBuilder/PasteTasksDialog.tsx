import { useEffect, useId, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { isolateDialog, trapTabKey } from "../../lib/focus"
import type { BuilderSnapshot, BuilderTeam } from "./model"
import { defaultPasteDeadline, MAX_PASTED_TASKS, pasteDeadlines, pastedTitles, pasteTasks } from "./pasteTasks"
import "../workflowLibrary/workflowLibrary.css"

interface Props {
  snapshot: BuilderSnapshot
  teams: readonly BuilderTeam[]
  /** The selected task, whose team and deadline become the defaults. */
  selected: string | null
  onAdd: (next: BuilderSnapshot, keys: string[]) => boolean
  onClose: () => void
  /** An event's own tasks get an owner now; a template's owner is picked when an event is created. */
  forEvent?: boolean
}

/**
 * "Paste tasks" replaces Quick entry (REVIEW §4): choose the team and the deadline, paste one task per line, see what will be
 * added, then add. No Waits for links are made and no existing task changes. The team is never guessed: it is the selected
 * task's team, or the person picks one.
 */
export function PasteTasksDialog({ snapshot, teams, selected, onAdd, onClose, forEvent = false }: Props) {
  const id = useId()
  const box = useRef<HTMLDivElement>(null), text = useRef<HTMLTextAreaElement>(null)
  const cancel = useRef(onClose)
  useEffect(() => { cancel.current = onClose }, [onClose])
  const selectedTeam = selected ? snapshot.stepTeams[selected] : undefined
  const [team, setTeam] = useState(selectedTeam && teams.some(item => item.id === selectedTeam) ? selectedTeam : "")
  const deadlines = pasteDeadlines(snapshot)
  const [deadline, setDeadline] = useState(() => defaultPasteDeadline(snapshot, selected))
  const [lines, setLines] = useState("")
  const [error, setError] = useState<string | null>(null)
  const titles = pastedTitles(lines)
  useEffect(() => {
    const dialog = box.current
    if (!dialog) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const restore = isolateDialog(dialog)
    text.current?.focus()
    const keys = (event: KeyboardEvent) => {
      trapTabKey(event, dialog)
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); cancel.current() }
    }
    document.addEventListener("keydown", keys, true)
    return () => { document.removeEventListener("keydown", keys, true); restore(); if (opener?.isConnected) opener.focus() }
  }, [])
  const add = () => {
    const result = pasteTasks(snapshot, titles, team, deadline)
    if (result.error) { setError(result.error); return }
    if (onAdd(result.snapshot, result.keys)) onClose()
  }
  const teamName = teams.find(item => item.id === team)?.name
  const deadlineLabel = deadlines.find(item => item.value === deadline)?.label
  return createPortal(<div className="wfl-dialog-backdrop" onClick={event => { if (event.currentTarget === event.target) onClose() }}>
    <div className="wfl-dialog card wfb-paste" ref={box} role="dialog" aria-modal="true" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`}>Paste tasks</h3>
      <div className="wfb-paste-fields">
        <label>Team<select value={team} onChange={event => { setTeam(event.target.value); setError(null) }}>
          <option value="" disabled>Choose a team</option>
          {teams.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
        <label>Deadline<select value={deadline} onChange={event => { setDeadline(event.target.value); setError(null) }}>
          {deadlines.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
        </select></label>
      </div>
      <label>One task per line<textarea ref={text} rows={5} value={lines} placeholder={"Print name tags\nBuy a thank-you gift"} onChange={event => { setLines(event.target.value); setError(null) }} /></label>
      <div aria-live="polite">
        {titles.length ? <>
          <p className="small"><b>{titles.length} task{titles.length === 1 ? "" : "s"} will be added{teamName ? ` to ${teamName}` : ""} · {deadlineLabel}</b></p>
          <ol className="wfb-paste-preview small">{titles.slice(0, MAX_PASTED_TASKS).map((title, index) => <li key={index}>{title}</li>)}</ol>
        </> : <p className="small muted">Nothing to add yet.</p>}
      </div>
      <p className="small muted">{forEvent ? "Owner: the team lead, or another officer on the team. You can change it in Task details." : "Owner: picked when you create an event. The team lead is suggested."}</p>
      {error && <p className="small late-text" role="alert">{error}</p>}
      <div className="action-row wfl-dialog-actions">
        <button type="button" className="btn btn-primary" disabled={!titles.length || !team} onClick={add}>Add tasks</button>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
      </div>
    </div>
  </div>, document.body)
}
