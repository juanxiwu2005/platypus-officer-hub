import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent } from "react"
import { useStore } from "../../data/store"
import { can } from "../../data/capabilities"
import type { ChecklistItem, ChecklistWhen, HandoverChecklistItem, OnboardingChecklist as Checklist, Role } from "../../data/types"
import { starterChecklist } from "../../data/checklistStarter"
import {
  CHECKLIST_WHEN, MAX_ITEM_TITLE, WHEN_LABEL, allRolesGet, checklistIdMaker, countForRole, countItems, getsItem, sanitizeChecklist, toggleCell, toggleColumn,
  toggleEveryone,
} from "../../lib/checklist"
import { sourceName } from "../../lib/sourceNames"
import { copyChanges, handoverCopies } from "../../lib/handoverChecklist"
import { addToWhen, limitNote, mapItem, removeItemTidy, setItemWhen, whenGroups } from "./onboarding/edit"
import { columnRoles, roleColumnGroups } from "./onboarding/columns"
import "../../styles/ck-01-onboarding-matrix.css"

/**
 * Settings › People & teams › New officers: the club's onboarding checklist as a role × item matrix (DECISIONS §8a, 2026-12-05).
 * One row per item, grouped by When (Day 1 … No deadline); one column per current role, team by team, each header with its team's
 * colour dot. Cells are checkboxes. A role's header ticks or clears its whole column; the "All roles" box ticks or clears a row.
 * "Add item" sits at the bottom of each group (Enter adds the next one); a title opens to rename it or change its When; × deletes it.
 * Every change saves at once through the store's validated `saveOnboardingChecklist` and can be undone (the last 30 versions made
 * here). Modules stay in storage (the handover copies their names) but are not shown. When the saved checklist changes from outside
 * (Reset demo, an import), the editor takes it as it is and clears its Undo history.
 * On a phone (560px and narrower) the matrix shows one role at a time, picked from a list, and never scrolls sideways.
 * Whoever may not change onboarding (`onboarding.edit`) sees the same matrix read-only. No dates and no AI here: "when" stays a label.
 * Below the matrix, one note per open handover that already has its own copy (made when its next officer was named): changes here
 * apply to the next person named, and "Update <first name>'s copy too" brings that copy up to date on request, never silently
 * (DECISIONS §11.18). That update is on the same Undo.
 */

const UNDO_LIMIT = 30
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const titleId = (id: string) => `ck-t-${id}`
const editId = (id: string) => `ck-e-${id}`
const deleteId = (id: string) => `ck-del-${id}`
const addId = (when: ChecklistWhen) => `ck-add-${when}`
const START_ID = "ck-start"

/** An item's title inside a control's name or a message, cut to about 40 characters. */
function shortTitle(title: string) {
  const t = title.trim()
  if (!t) return "untitled item"
  return t.length > 40 ? `${t.slice(0, 39).trimEnd()}…` : t
}
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim()

/** The saved checklist as the editor can show it: sanitized with the current roles. Null when nothing (readable) is saved. */
const readSaved = (raw: unknown, roleIds: readonly string[], today: string) => raw == null ? null : sanitizeChecklist(raw, roleIds, today)
const EMPTY: Checklist = { version: 1, modules: [], updatedOn: "" }

/** The row being renamed (its title and When change together), or the group whose "Add item" field is open. */
interface Editing { id: string; title: string; when: ChecklistWhen }
interface Adding { when: ChecklistWhen; title: string }
/** One Undo step: the template as it was, or an open handover's copy as it was before "Update … copy too". */
type UndoStep = { template: Checklist | null } | { roleId: string; items: HandoverChecklistItem[] }

export default function OnboardingChecklist() {
  const { state, tryDispatch, getState, saveProblem } = useStore()
  const editable = can(state, "onboarding.edit")
  const raw = state.org.onboardingChecklist ?? null
  const roles = state.roles
  const roleKey = roles.map(r => r.id).join("\n")
  const roleIds = useMemo(() => roleKey ? roleKey.split("\n") : [], [roleKey])
  const saved = useMemo(() => readSaved(raw, roleIds, state.today), [raw, roleIds, state.today])
  // Teams are read live from People & teams: renaming or recolouring a team, or moving a role, changes the columns at once.
  const groups = useMemo(() => roleColumnGroups(roles, state.org.workflowTeams, state.org.workflowRoleTeams), [roles, state.org.workflowTeams, state.org.workflowRoleTeams])
  const cols = useMemo(() => columnRoles(roles, groups), [roles, groups])
  const teamOf = useMemo(() => new Map(groups.flatMap(g => g.roleIds.map(id => [id, g] as const))), [groups])
  /** The stored value (by identity) the Undo history builds on. */
  const base = useRef<unknown>(raw)
  const [undoStack, setUndoStack] = useState<UndoStep[]>([])
  const undoRef = useRef(undoStack)
  const [failed, setFailed] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [editing, setEditingState] = useState<Editing | null>(null)
  const editingRef = useRef(editing)
  const [adding, setAddingState] = useState<Adding | null>(null)
  const addingRef = useRef(adding)
  const [pickState, setPick] = useState<string | null>(null)
  const pick = pickState && cols.some(r => r.id === pickState) ? pickState : cols[0]?.id ?? null
  const focusNext = useRef<string | null>(null)
  const [, setTick] = useState(0)
  const wrapRef = useRef<HTMLDivElement>(null)

  const setUndo = (next: UndoStep[]) => { undoRef.current = next; setUndoStack(next) }
  const setEditing = (next: Editing | null) => { editingRef.current = next; setEditingState(next) }
  const setAdding = (next: Adding | null) => { addingRef.current = next; setAddingState(next) }
  const focusLater = (id: string) => { focusNext.current = id; setTick(n => n + 1) }
  const current = () => { const s = getState(); return readSaved(s.org.onboardingChecklist ?? null, s.roles.map(r => r.id), s.today) }

  /** Saves `next` with a message for the status line; a version that changed the store goes on the Undo stack. */
  const save = (next: Checklist | null, message: string | null = null): boolean => {
    const before = current()
    if (!tryDispatch({ type: "saveOnboardingChecklist", checklist: next })) {
      if (saveProblem()) setFailed(true)
      return false
    }
    setUndo([...undoRef.current, { template: before }].slice(-UNDO_LIMIT))
    base.current = getState().org.onboardingChecklist ?? null
    setFailed(false); setNote(message)
    return true
  }
  /** A discrete change to the saved checklist (an empty one when nothing is saved yet). */
  const act = (fn: (c: Checklist) => Checklist, message: string | null = null, focus?: string) => {
    const now = current() ?? EMPTY
    const next = fn(now)
    if (next === now) return
    if (save(next, message) && focus) focusLater(focus)
  }

  /** Saves the open rename (Enter, focus leaving the row, the page hidden, the editor closing); `cancel` (Escape) keeps the old one. */
  const commitEdit = (focusBack: boolean, cancel = false) => {
    const e = editingRef.current
    if (!e) return
    setEditing(null)
    const c = current()
    const at = c?.modules.flatMap(m => m.items.map(item => ({ m, item }))).find(x => x.item.id === e.id)
    if (c && at && !cancel) {
      const title = oneLine(e.title)
      let next = title && title !== at.item.title ? mapItem(c, e.id, i => ({ ...i, title })) : c
      next = setItemWhen(next, e.id, e.when)
      const moved = (at.item.when ?? at.m.when) !== e.when
      if (next !== c) save(next, moved ? `Moved “${shortTitle(title || at.item.title)}” to ${WHEN_LABEL[e.when]}` : null)
    }
    if (focusBack) focusLater(titleId(e.id))
  }
  /** Adds what the open "Add item" field holds; `keepOpen` (Enter) leaves an empty field open for the next item. */
  const commitAdd = (keepOpen: boolean) => {
    const a = addingRef.current
    if (!a) return
    const title = oneLine(a.title)
    if (title) {
      const c = current()
      const r = addToWhen(c, a.when, title, checklistIdMaker(c))
      if (r.added) save(r.checklist, `Added “${shortTitle(title)}” for every role`)
      else setNote(limitNote(r))
    }
    if (title && keepOpen) { setAdding({ when: a.when, title: "" }); focusLater(addId(a.when)) }
    else setAdding(null)
  }
  const commitAll = () => { commitEdit(false); commitAdd(false) }
  const undo = () => {
    commitAll()
    const stack = undoRef.current
    if (!stack.length) return
    const step = stack[stack.length - 1]
    const done = "template" in step
      ? tryDispatch({ type: "saveOnboardingChecklist", checklist: step.template })
      : tryDispatch({ type: "handoffAction", action: { kind: "checklistCopyUpdate", roleId: step.roleId, items: step.items } })
    if (!done) { if (saveProblem()) setFailed(true); return }
    setUndo(stack.slice(0, -1))
    base.current = getState().org.onboardingChecklist ?? null
    setFailed(false); setNote("Undid the last change.")
  }

  // An open rename or "Add item" field is saved when the page is hidden or left, and when the editor closes.
  const commitRef = useRef(commitAll)
  commitRef.current = commitAll
  useEffect(() => {
    const leave = () => commitRef.current()
    const hidden = () => { if (document.visibilityState === "hidden") commitRef.current() }
    window.addEventListener("pagehide", leave)
    document.addEventListener("visibilitychange", hidden)
    return () => { window.removeEventListener("pagehide", leave); document.removeEventListener("visibilitychange", hidden); commitRef.current() }
  }, [])
  // The saved checklist changed from outside (Reset demo, an import): show it, and drop the old Undo history and open fields.
  useEffect(() => {
    if (raw === base.current) return
    base.current = raw
    setUndo([]); setEditing(null); setAdding(null); setFailed(false); setNote(null)
  }, [raw])
  useEffect(() => {
    const id = focusNext.current
    if (!id) return
    focusNext.current = null
    document.getElementById(id)?.focus()
  })

  const total = saved ? countItems(saved) : 0
  const hasItems = total > 0
  const showMatrix = cols.length > 0 && (hasItems || editable)
  // Frozen header: the frame is the matrix's own scroll box. Its height is what the screen has left below the top bar once what
  // follows the frame on the page fits, so its sticky header stays in view like a spreadsheet's; never less than header and one row.
  useLayoutEffect(() => {
    const wrap = wrapRef.current
    if (!wrap || typeof ResizeObserver === "undefined") return
    const fit = () => {
      const bar = document.querySelector(".topbar")?.getBoundingClientRect().height ?? 0
      const below = Math.max(0, document.documentElement.scrollHeight - (wrap.getBoundingClientRect().bottom + window.scrollY))
      const head = Math.ceil(wrap.querySelector("thead")?.getBoundingClientRect().height ?? 0)
      const row = Math.ceil(wrap.querySelector("tbody tr")?.getBoundingClientRect().height ?? 0)
      const screen = window.innerHeight - bar - 8
      wrap.style.setProperty("--ck-head-h", `${head}px`)
      wrap.style.setProperty("--ck-frame-h", `${Math.floor(Math.max(Math.min(head + row, screen), screen - below))}px`)
    }
    fit()
    const watch = new ResizeObserver(fit)
    watch.observe(document.body)
    window.addEventListener("resize", fit)
    return () => { watch.disconnect(); window.removeEventListener("resize", fit) }
  }, [showMatrix])

  const whenRows = whenGroups(saved)
  // An editor sees every group, so any When can take a new item; a reader sees only groups with items.
  const shown = editable ? whenRows : whenRows.filter(g => g.rows.length)

  const column = (r: Role) => {
    commitAll()
    const full = !!saved && hasItems && countForRole(saved, r.id) === total
    act(c => toggleColumn(c, r.id, roleIds), full ? `${r.displayName} gets no items now` : `${r.displayName} gets every item now`)
  }
  const row = (item: ChecklistItem) => {
    commitAll()
    const all = allRolesGet(item, roleIds)
    act(c => mapItem(c, item.id, i => toggleEveryone(i, roleIds)), all ? `No role gets “${shortTitle(item.title)}” now` : `Every role gets “${shortTitle(item.title)}” now`)
  }
  const cell = (item: ChecklistItem, roleId: string) => { commitAll(); act(c => mapItem(c, item.id, i => toggleCell(i, roleId, roleIds))) }
  const remove = (item: ChecklistItem, when: ChecklistWhen) => {
    commitAll()
    const g = whenRows.find(x => x.when === when)!.rows, k = g.findIndex(x => x.item.id === item.id)
    const near = g[k + 1] ?? g[k - 1]
    act(c => removeItemTidy(c, item.id), `Deleted “${shortTitle(item.title)}”`, near ? deleteId(near.item.id) : addId(when))
  }
  const startEdit = (item: ChecklistItem, when: ChecklistWhen) => { commitAll(); setEditing({ id: item.id, title: item.title, when }); focusLater(editId(item.id)) }
  const startAdd = (when: ChecklistWhen) => { commitAll(); setAdding({ when, title: "" }); focusLater(addId(when)) }
  const starter = () => {
    const next = starterChecklist(getState())
    if (save(next, `Added ${plural(countItems(next), "starter item")}`)) focusLater("ck-matrix-frame")
  }
  /** "Update <first name>'s copy too": the open handover's copy takes the template's items for the role (ticks kept). */
  const updateCopy = (roleId: string, who: string) => {
    commitAll()
    const before = getState().handoffRoles.find(h => h.roleId === roleId)?.checklist ?? []
    if (!tryDispatch({ type: "handoffAction", action: { kind: "checklistCopyUpdate", roleId } })) { if (saveProblem()) setFailed(true); return }
    const n = getState().handoffRoles.find(h => h.roleId === roleId)?.checklist?.length ?? 0
    setUndo([...undoRef.current, { roleId, items: before }].slice(-UNDO_LIMIT))
    setFailed(false); setNote(`${who}'s handover now has ${plural(n, "item")}`)
    focusLater("onboarding-status")
  }
  /** Focus leaving the edit row (its title field and When list) saves it. */
  const leaveEdit = (e: FocusEvent<HTMLElement>) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) commitEdit(false) }
  const editKey = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); commitEdit(true, true) }
    else if (e.key === "Enter" && e.target instanceof HTMLInputElement) { e.preventDefault(); commitEdit(true) }
  }
  const addKey = (when: ChecklistWhen, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") { e.preventDefault(); commitAdd(true) }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setAdding(null); focusLater(addId(when)) }
  }

  const unreadable = raw !== null && saved === null
  const statusText = failed ? null : note ?? (undoStack.length ? "Saved" : null)
  const offOnPhone = (roleId: string) => roleId === pick ? "" : " is-off"
  const span = cols.length + 2
  const copies = handoverCopies(state).map(roleId => {
    const who = state.people.find(p => p.id === state.handoffRoles.find(h => h.roleId === roleId)?.incomingId)
    const name = who?.name.trim() || "The next officer"
    return { roleId, name, button: who?.name.trim() ? `Update ${name.split(/\s+/)[0]}'s copy too` : "Update that copy too", role: roles.find(r => r.id === roleId)?.displayName ?? "", changes: copyChanges(state, roleId) }
  })

  return <section className="st-group form-stack ck-root" data-testid="onboarding-settings" aria-labelledby="ck-heading">
    <div className="ck-head">
      <h3 id="ck-heading" className="st-subhead">Checklist for the one-on-one</h3>
      <p className="ck-affects" data-testid="onboarding-affects"><b>Shows on:</b> Handover step 4 · Handoffs board</p>
    </div>
    {failed && <p className="ck-status is-err" role="alert" data-testid="onboarding-failed">Saving failed. Nothing was changed.</p>}
    <p className="ck-status" id="onboarding-status" tabIndex={-1} role="status" data-testid="onboarding-status">{statusText}
      {!!undoStack.length && !failed && <> <button type="button" className="link" onClick={undo}>Undo</button></>}</p>
    {!hasItems && <div className="ck-empty" data-testid="onboarding-empty">
      {unreadable && <p className="ck-unreadable">The saved checklist could not be read.</p>}
      <p>No checklist yet. New officers will only see the five handover steps.</p>
      {editable && <button type="button" id={START_ID} className="btn btn-primary small" onClick={starter}>Use the Platypus starter</button>}
    </div>}
    {showMatrix && <>
      <label className="ck-pick"><span>Role</span>
        <select value={pick ?? ""} onChange={e => setPick(e.target.value)} data-testid="onboarding-role-pick">
          {cols.map(r => <option key={r.id} value={r.id}>{r.displayName} ({plural(saved ? countForRole(saved, r.id) : 0, "item")})</option>)}
        </select>
      </label>
      <div className="ck-wrap" id="ck-matrix-frame" ref={wrapRef} role="region" aria-label="Checklist matrix" tabIndex={0} data-testid="onboarding-frame">
        <table className="ck-table" data-testid="onboarding-matrix">
          <thead><tr>
            <th scope="col" className="ck-it">Item</th>
            <th scope="col" className="ck-c ck-all"><span className="ck-rh"><span className="ck-rh-name">All roles</span></span></th>
            {cols.map(r => {
              const g = teamOf.get(r.id), n = saved ? countForRole(saved, r.id) : 0, full = hasItems && n === total
              // The name starts with the words on the header, role then count (WCAG 2.5.3), so the space between them is in the page too.
              const label = `${r.displayName} ${plural(n, "item")} of ${total}, ${g?.name ?? "Not in a team"}`
              const body = <><span className="ck-rh-name">{r.displayName}</span>{" "}
                <small aria-hidden="true"><i className={`ck-tdot ${g?.tone == null ? "wfx-tone-none" : `wfx-tone-${g.tone}`}`} />{plural(n, "item")}</small></>
              return <th key={r.id} scope="col" className={`ck-c${offOnPhone(r.id)}`} data-testid="onboarding-role" data-role-id={r.id} data-team-id={g?.teamId ?? ""}>
                {editable
                  ? <button type="button" className="ck-rh" aria-label={`${label}. ${full ? "Clear" : "Tick"} the whole column`} title={`${full ? "Clear" : "Tick"} every item for ${r.displayName}`}
                    disabled={!hasItems} onClick={() => column(r)}>{body}</button>
                  : <span className="ck-rh" title={label}>{body}</span>}
              </th>
            })}
          </tr></thead>
          {shown.map(g => <tbody key={g.when} data-testid="onboarding-group" data-when={g.when}>
            <tr className="ck-group"><th scope="rowgroup" colSpan={span}><span className="ck-gh">{WHEN_LABEL[g.when]}<small>{plural(g.rows.length, "item")}</small></span></th></tr>
            {g.rows.map(({ item }, k) => {
              const name = shortTitle(item.title), all = allRolesGet(item, roleIds), some = !all && roleIds.some(id => getsItem(item, id))
              return <tr key={item.id} className={`ck-item${k % 2 ? " is-z" : ""}`} data-testid="onboarding-item" data-item-id={item.id}>
                <th scope="row" className="ck-it">
                  {editing?.id === item.id
                    ? <div className="ck-cell ck-edit" onBlur={leaveEdit} onKeyDown={editKey}>
                      <input id={editId(item.id)} type="text" aria-label="Item title" value={editing.title} maxLength={MAX_ITEM_TITLE} onChange={e => setEditing({ ...editing, title: e.target.value })} />
                      <select aria-label={`When for ${name}`} value={editing.when} onChange={e => setEditing({ ...editing, when: e.target.value as ChecklistWhen })}>
                        {CHECKLIST_WHEN.map(w => <option key={w} value={w}>{WHEN_LABEL[w]}</option>)}
                      </select>
                    </div>
                    : <div className="ck-cell">
                      {editable
                        ? <button type="button" id={titleId(item.id)} className="ck-ttl" aria-label={`Edit ${item.title.trim() || name}`} title="Rename or change When" onClick={() => startEdit(item, g.when)}>{item.title}</button>
                        : <span className="ck-ttl">{item.title}</span>}
                      {/* A short chip; the full source name is in the hover title (record IDs never reach the screen). */}
                      {item.source && <span className="rule-id" data-source-id={item.source} title={sourceName(item.source)}>ASU rule</span>}
                      {editable && <button type="button" id={deleteId(item.id)} className="ck-del" aria-label={`Delete ${name}`} title="Delete" onClick={() => remove(item, g.when)}>×</button>}
                    </div>}
                </th>
                <td className="ck-c ck-all"><label className="ck-cb"><input type="checkbox" checked={all} disabled={!editable} aria-label={`All roles get ${name}`}
                  ref={el => { if (el) el.indeterminate = some }} onChange={() => row(item)} /></label></td>
                {cols.map(r => <td key={r.id} className={`ck-c${offOnPhone(r.id)}`}><label className="ck-cb"><input type="checkbox" checked={getsItem(item, r.id)} disabled={!editable}
                  aria-label={`${r.displayName} gets ${name}`} onChange={() => cell(item, r.id)} /></label></td>)}
              </tr>
            })}
            {editable && <tr className="ck-add-row">
              <td className="ck-it">{adding?.when === g.when
                ? <div className="ck-cell"><input id={addId(g.when)} type="text" aria-label={`New item for ${WHEN_LABEL[g.when]}`} placeholder="New item" maxLength={MAX_ITEM_TITLE} value={adding.title}
                  onChange={e => setAdding({ when: g.when, title: e.target.value })} onKeyDown={e => addKey(g.when, e)} onBlur={() => commitAdd(false)} /></div>
                : <button type="button" id={addId(g.when)} className="ck-addb" aria-label={`Add item to ${WHEN_LABEL[g.when]}`} onClick={() => startAdd(g.when)}>+ Add item</button>}</td>
              <td colSpan={span - 1} />
            </tr>}
          </tbody>)}
        </table>
      </div>
    </>}
    {editable && copies.map(c => <p key={c.roleId} className="ck-copy" data-testid="onboarding-copy-note" data-role-id={c.roleId}>
      <span>{c.name}'s handover ({c.role}) already has its own copy. Changes here apply to the next person you name.
        {c.changes > 0 && <> <b>{plural(c.changes, "change")} not in that copy.</b></>}</span>
      {c.changes > 0 && <button type="button" className="link ck-copy-b" onClick={() => updateCopy(c.roleId, c.name)}>{c.button}</button>}
    </p>)}
  </section>
}
