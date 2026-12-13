import { useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import type { DemoState, Node } from "../data/types"
import { useStore } from "../data/store"
import { officers } from "../data/permissions"
import { teamMembers } from "../data/teamLeads"
import { saveFailedText, taskDefinitionKey, validTaskLinks } from "./data"
import { taskLinks } from "./links"
import { buildReminderFacts } from "../reminders/facts"
import { sameJson } from "../lib/sameJson"
import { lockPageScroll } from "../lib/scrollLock"

/** A club task with no notes and only the old filler reason: the edit box starts empty, as Task Details shows no line (2026-12-12). */
const fillerOnly = (node: Node) => (!node.eventId || !!node.clubTask) && node.why === "Supports our club's plan."

export function TaskEditPanel({ node, due, ownerOnly = false, onClose }: { node: Node; due: string | null; ownerOnly?: boolean; onClose: () => void }) {
  const { state, confirmDispatch, saveProblem, getState } = useStore()
  const [title, setTitle] = useState(node.title), [instructions, setInstructions] = useState(node.instructions ?? (fillerOnly(node) ? "" : buildReminderFacts(state, node.id)?.requirement ?? ""))
  const [owner, setOwner] = useState(node.ownerId ?? ""), [date, setDate] = useState(due ?? "")
  const [links, setLinks] = useState(() => taskLinks(state, node).map((link, index) => ({ ...link, key: `existing-${index}` })))
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)
  const eligible = ownerOnly ? new Set(teamMembers(state, node.teamId ?? "")) : null
  const owners = officers(state).filter(person => !eligible || eligible.has(person.id))
  // A team lead's owner-only edit already lists the team alone; the full edit lists the task's team first (Juanxi 2026-12-12).
  const choices = ownerOnly ? { team: null, members: [], others: owners } : ownerChoices(state, node)
  const base = useRef(taskDefinitionKey(node)), originalDate = useRef(due)
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null, unlockScroll = lockPageScroll()
    panel.current?.querySelector<HTMLElement>("input, select")?.focus()
    function key(event: KeyboardEvent) {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose() }
      if (event.key !== "Tab") return
      const elements = Array.from(panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href]') ?? [])
      const first = elements[0], last = elements.at(-1)
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
      event.stopPropagation()
    }
    document.addEventListener("keydown", key, true)
    return () => { unlockScroll(); document.removeEventListener("keydown", key, true); opener?.focus() }
  }, [onClose])
  async function save() {
    if (saving) return
    if (ownerOnly) {
      setSaving(true)
      try {
        if (owner !== node.ownerId && !await confirmDispatch({ type: "assignTeamTask", nodeId: node.id, ownerId: owner, expectedTask: base.current })) {
          setError(saveFailedText(saveProblem(), "Owner not saved. Try again.")); return
        }
        onClose()
      } finally { setSaving(false) }
      return
    }
    const externalLinks = links.map(({ label, url }) => ({ label: label.trim(), url: url.trim() }))
    if (!title.trim()) { setError("Enter a task name."); return }
    if (!validTaskLinks(externalLinks)) { setError("Give each link a label and a complete http or https URL, without sign-in credentials."); return }
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) { setError("Choose a valid due date."); return }
    const patch = { title: title.trim(), instructions: instructions.trim(), ownerId: owner || null, externalLinks, ...(date !== originalDate.current ? { clubDeadlineOverride: date || null } : {}) }
    setSaving(true)
    try {
      const accepted = await confirmDispatch({ type: "updateNode", id: node.id, patch, expectedTask: base.current })
      const saved = getState().nodes.find(n => n.id === node.id)
      if (!accepted || saved?.title !== patch.title || saved.instructions !== patch.instructions || saved.ownerId !== patch.ownerId || !sameJson(saved.externalLinks, externalLinks)) { setError(saveFailedText(saveProblem(), "Changes not saved. Try again.")); return }
      onClose()
    } finally { setSaving(false) }
  }
  return createPortal(<div className="task-edit-backdrop"><div className="task-edit-panel" role="dialog" aria-modal="true" aria-labelledby="edit-task-heading" ref={panel} data-testid="task-edit">
    <header><h2 id="edit-task-heading">Edit task</h2><button type="button" className="btn btn-quiet" aria-label="Close task editor" onClick={onClose}>×</button></header>
    <form onSubmit={e => { e.preventDefault(); void save() }}>
      <div className="task-edit-fields">
        {!ownerOnly && <><label>Task name<input value={title} maxLength={100} required onChange={e => setTitle(e.target.value)} /></label>
        <label>Task instructions<textarea aria-label="Task instructions" value={instructions} maxLength={1200} rows={4} onChange={e => setInstructions(e.target.value)} /></label></>}
        <div className="task-edit-pair">
          {!ownerOnly && <label>Due<input type="date" value={date} data-testid="due-input" onChange={e => setDate(e.target.value)} /></label>}
          <label>Owner<select value={owner} data-testid="owner-select" onChange={e => setOwner(e.target.value)}>
            {(!ownerOnly || !node.ownerId) && <option value="" disabled={ownerOnly}>No owner</option>}
            {choices.team ? <><optgroup label={choices.team}>{choices.members.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</optgroup>
              <optgroup label="Everyone else">{choices.others.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</optgroup></>
              : owners.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
            {node.ownerId && !owners.some(person => person.id === node.ownerId) && <option value={node.ownerId}>{state.people.find(person => person.id === node.ownerId)?.name ?? "Former teammate"}</option>}
          </select></label>
        </div>
        {!ownerOnly && <fieldset className="task-link-editor"><legend>External links</legend>{links.map((link, index) => <div className="task-link-row" key={link.key}><label><span className="sr-only">Link {index + 1} label</span><input value={link.label} maxLength={100} placeholder="Label" onChange={e => setLinks(links.map(x => x.key === link.key ? { ...x, label: e.target.value } : x))} /></label><label><span className="sr-only">Link {index + 1} URL</span><input type="url" value={link.url} maxLength={2048} placeholder="https://…" onChange={e => setLinks(links.map(x => x.key === link.key ? { ...x, url: e.target.value } : x))} /></label><button type="button" className="btn btn-quiet small" aria-label={`Remove link ${index + 1}`} onClick={() => setLinks(links.filter(x => x.key !== link.key))}>×</button></div>)}<button type="button" className="btn small" disabled={links.length >= 8} onClick={() => setLinks([...links, { key: crypto.randomUUID(), label: "", url: "" }])}>+ Add link</button></fieldset>}
        {error && <p role="alert" className="small late-text">{error}</p>}
      </div>
      <footer><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="submit" className="btn btn-primary" disabled={saving}>{saving ? "Saving…" : "Save changes"}</button></footer>
    </form>
  </div></div>, document.body)
}

/**
 * Owner choices for an event task: the officers on the task's team come first, then everyone else (Juanxi 2026-12-12).
 * A task with no team, or a team with no officers, lists every officer as before.
 */
export function ownerChoices(state: DemoState, node: Pick<Node, "teamId">) {
  const people = officers(state)
  const team = node.teamId ? state.org.workflowTeams?.find(item => item.id === node.teamId) : undefined
  const ids = team ? new Set(teamMembers(state, team.id)) : new Set<string>()
  const members = people.filter(person => ids.has(person.id))
  if (!team || !members.length) return { team: null, members: [] as typeof people, others: people }
  return { team: `${team.name.trim()} team`, members, others: people.filter(person => !ids.has(person.id)) }
}
