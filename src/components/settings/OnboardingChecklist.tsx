import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react"
import { useStore } from "../../data/store"
import { can } from "../../data/capabilities"
import type { ChecklistItem, ChecklistWhen, HandoverChecklistItem, OnboardingChecklist as Checklist } from "../../data/types"
import { starterChecklist } from "../../data/checklistStarter"
import { CHECKLIST_WHEN, MAX_ITEM_TITLE, WHEN_LABEL, capText, checklistIdMaker, countItems, sameChecklist, sanitizeChecklist } from "../../lib/checklist"
import { sourceName } from "../../lib/sourceNames"
import { copyChanges, handoverCopies } from "../../lib/handoverChecklist"
import { addToWhen, limitNote, locate, mapItem, moveItem, removeItemTidy, whenGroups } from "./onboarding/edit"
import { useChecklistDrag, type ChecklistDrop } from "./onboarding/useChecklistDrag"
import { SettingsSaves } from "./useSectionSave"
import "../../styles/ck-01-onboarding-list.css"

const UNDO_LIMIT = 30
const SAVE_DELAY = 500
const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`
const addId = (when: ChecklistWhen) => `ck-add-${when}`
const handleId = (id: string) => `ck-grip-${id}`
const deadlineId = (id: string) => `ck-deadline-${id}`
const deleteId = (id: string) => `ck-del-${id}`
const cancelId = (id: string) => `ck-cancel-${id}`

const readSaved = (raw: unknown, roleIds: readonly string[], today: string) => raw == null ? null : sanitizeChecklist(raw, roleIds, today)
const sameSaved = (a: Checklist | null, b: Checklist | null) => a === b || (!!a && !!b && sameChecklist(a, b))
const shortTitle = (title: string) => title.length > 40 ? `${title.slice(0, 39).trimEnd()}…` : title

type Edit = { id: string; title: string }
type Adding = { when: ChecklistWhen; title: string }
type UndoStep = { template: Checklist | null } | { roleId: string; items: HandoverChecklistItem[] }

/** The shared one-on-one checklist. Its checkmarks here are only a preview and never reach the store. */
export default function OnboardingChecklist() {
  const { state, tryDispatch, getState, saveProblem } = useStore()
  const saves = useContext(SettingsSaves)
  const editable = can(state, "onboarding.edit")
  const raw = state.org.onboardingChecklist ?? null
  const roleKey = state.roles.map(r => r.id).join("\n")
  const saved = useMemo(() => readSaved(raw, roleKey ? roleKey.split("\n") : [], state.today), [raw, roleKey, state.today])
  const base = useRef(raw)
  const history = useRef<UndoStep[]>([])
  const [undoCount, setUndoCount] = useState(0)
  const [failed, setFailed] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [edit, setEditState] = useState<Edit | null>(null)
  const editRef = useRef<Edit | null>(null)
  const [adding, setAddingState] = useState<Adding | null>(null)
  const addingRef = useRef<Adding | null>(null)
  const [confirm, setConfirm] = useState<string | null>(null)
  const [previewTicks, setPreviewTicks] = useState<ReadonlySet<string>>(() => new Set())
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const focusNext = useRef<string | null>(null)
  const [, setFocusTick] = useState(0)
  const list = useRef<HTMLDivElement>(null)

  const setEdit = (value: Edit | null) => { editRef.current = value; setEditState(value) }
  const setAdding = (value: Adding | null) => { addingRef.current = value; setAddingState(value) }
  const focusLater = (id: string) => { focusNext.current = id; setFocusTick(n => n + 1) }
  const setHistory = (value: UndoStep[]) => { history.current = value; setUndoCount(value.length) }
  const remember = (step: UndoStep) => setHistory([...history.current, step].slice(-UNDO_LIMIT))
  const current = () => { const s = getState(); return readSaved(s.org.onboardingChecklist ?? null, s.roles.map(r => r.id), s.today) }
  const stopTimer = () => { if (timer.current !== null) { clearTimeout(timer.current); timer.current = null } }

  const save = (next: Checklist | null, message = "Saved"): boolean => {
    const before = current()
    if (sameSaved(before, next)) return true
    if (!tryDispatch({ type: "saveOnboardingChecklist", checklist: next })) {
      setFailed(!!saveProblem())
      return false
    }
    remember({ template: before })
    base.current = getState().org.onboardingChecklist ?? null
    setFailed(false); setNote(message)
    return true
  }

  const commitTitle = (close: boolean): boolean => {
    stopTimer()
    const draft = editRef.current
    if (!draft) return true
    const c = current()
    const at = c && locate(c, draft.id)
    const original = c && at ? c.modules[at.mi].items[at.ii] : null
    const title = capText(draft.title, MAX_ITEM_TITLE)
    if (c && original && title && title !== original.title && !save(mapItem(c, draft.id, i => ({ ...i, title })))) return false
    if (close) setEdit(null)
    return true
  }
  const changeTitle = (id: string, title: string) => {
    if (editRef.current && editRef.current.id !== id && !commitTitle(true)) return
    stopTimer()
    setEdit({ id, title })
    timer.current = setTimeout(() => commitTitle(false), SAVE_DELAY)
  }

  const commitAdd = (keepOpen: boolean): boolean => {
    const draft = addingRef.current
    if (!draft) return true
    const title = capText(draft.title, MAX_ITEM_TITLE)
    if (title) {
      const s = getState(), c = current()
      const makeId = checklistIdMaker(c, s.handoffRoles.flatMap(h => h.checklist?.map(i => i.id) ?? []))
      const result = addToWhen(c, draft.when, title, makeId)
      if (!result.added) {
        setNote(limitNote(result))
        if (!keepOpen) setAdding(null)
        return !keepOpen
      }
      if (!save(result.checklist, `Added “${shortTitle(title)}”`)) return false
    }
    setAdding(keepOpen ? { when: draft.when, title: "" } : null)
    return true
  }
  const flush = () => commitTitle(true) && commitAdd(false)
  const flushRef = useRef(flush)
  flushRef.current = flush
  useEffect(() => {
    const leave = () => flushRef.current()
    const hidden = () => { if (document.visibilityState === "hidden") leave() }
    saves?.add(leave)
    window.addEventListener("pagehide", leave)
    document.addEventListener("visibilitychange", hidden)
    return () => {
      saves?.delete(leave)
      window.removeEventListener("pagehide", leave)
      document.removeEventListener("visibilitychange", hidden)
      leave()
    }
  }, [saves])

  // A server acknowledgement may have new object identities and still represent the same template.
  useEffect(() => {
    const changed = !sameSaved(raw, base.current)
    base.current = raw
    if (!changed) return
    stopTimer(); setHistory([]); setEdit(null); setAdding(null)
    setConfirm(null); setPreviewTicks(new Set()); setFailed(false); setNote(null)
  }, [raw])
  useEffect(() => {
    setPreviewTicks(new Set()); setConfirm(null); setHistory([]); setFailed(false); setNote(null)
  }, [state.viewerId])
  useLayoutEffect(() => {
    const id = focusNext.current
    focusNext.current = null
    if (id) document.getElementById(id)?.focus()
  })

  const undo = () => {
    if (!flush()) return
    const step = history.current.at(-1)
    if (!step) return
    const done = "template" in step
      ? tryDispatch({ type: "saveOnboardingChecklist", checklist: step.template })
      : tryDispatch({ type: "handoffAction", action: { kind: "checklistCopyUpdate", roleId: step.roleId, items: step.items } })
    if (!done) { setFailed(!!saveProblem()); return }
    setHistory(history.current.slice(0, -1))
    base.current = getState().org.onboardingChecklist ?? null
    setConfirm(null); setFailed(false); setNote("Undid the last change.")
  }

  const move = (itemId: string, to: ChecklistDrop, focusId: string) => {
    if (!flush()) return
    const c = current()
    if (!c) return
    const at = locate(c, itemId)
    if (!at) return
    const next = moveItem(c, itemId, to.when, to.beforeItemId)
    if (next !== c && save(next, `Moved “${shortTitle(c.modules[at.mi].items[at.ii].title)}” · ${WHEN_LABEL[to.when]}`)) focusLater(focusId)
  }
  const drag = useChecklistDrag(list, editable && !confirm, (id, target) => move(id, target, handleId(id)))

  const groups = whenGroups(saved)
  const moveByKey = (event: KeyboardEvent<HTMLButtonElement>, itemId: string, when: ChecklistWhen) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return
    event.preventDefault()
    const groupIndex = CHECKLIST_WHEN.indexOf(when), group = groups[groupIndex]
    const index = group.rows.findIndex(row => row.item.id === itemId)
    const up = event.key === "ArrowUp"
    const adjacent = index + (up ? -1 : 1)
    if (group.rows[adjacent]) {
      move(itemId, { when, beforeItemId: group.rows[up ? adjacent : adjacent + 1]?.item.id ?? null }, handleId(itemId))
    } else {
      const next = groups[groupIndex + (up ? -1 : 1)]
      if (next) move(itemId, { when: next.when, beforeItemId: up ? null : next.rows[0]?.item.id ?? null }, handleId(itemId))
    }
  }

  const cancelDelete = (id: string) => { setConfirm(null); focusLater(deleteId(id)) }
  const remove = (item: ChecklistItem, when: ChecklistWhen) => {
    if (!flush()) return
    const c = current()
    if (!c || !save(removeItemTidy(c, item.id), `Deleted “${shortTitle(item.title)}”`)) return
    const rows = groups.find(group => group.when === when)!.rows
    const index = rows.findIndex(row => row.item.id === item.id)
    const near = rows[index + 1] ?? rows[index - 1]
    setConfirm(null)
    setPreviewTicks(previous => { const next = new Set(previous); next.delete(item.id); return next })
    focusLater(near ? deleteId(near.item.id) : addId(when))
  }
  const starter = () => {
    if (!flush()) return
    const s = getState()
    const makeId = checklistIdMaker(current(), s.handoffRoles.flatMap(h => h.checklist?.map(i => i.id) ?? []))
    const next = starterChecklist(s, makeId)
    if (save(next, `Added ${plural(countItems(next), "starter item")}`)) focusLater("onboarding-list")
  }
  const updateCopy = (roleId: string, who: string) => {
    if (!flush()) return
    const before = getState().handoffRoles.find(h => h.roleId === roleId)?.checklist ?? []
    if (!tryDispatch({ type: "handoffAction", action: { kind: "checklistCopyUpdate", roleId } })) { setFailed(!!saveProblem()); return }
    const n = getState().handoffRoles.find(h => h.roleId === roleId)?.checklist?.length ?? 0
    remember({ roleId, items: before })
    setFailed(false); setNote(`${who}'s handover now has ${plural(n, "item")}`)
    focusLater("onboarding-status")
  }

  const hasItems = !!saved && countItems(saved) > 0
  const shown = editable ? groups : groups.filter(group => group.rows.length)
  return <section className="st-group form-stack ck-root ctl-sm" data-testid="onboarding-settings" aria-labelledby="ck-heading">
    <div className="ck-head">
      <h3 id="ck-heading" className="st-subhead">Checklist for the one-on-one</h3>
      <p className={`ck-status${failed ? " is-err" : ""}`} id="onboarding-status" tabIndex={-1} role="status" data-testid="onboarding-status">
        <span>{failed ? "Saving failed. Nothing was changed." : note}</span>
        {editable && undoCount > 0 && !failed && <><span aria-hidden="true">·</span><button type="button" className="link" onClick={undo}>Undo</button></>}
      </p>
      <p className="ck-affects" data-testid="onboarding-affects"><b>Shows on:</b> Handover step 4 · Handoffs board</p>
      <p id="ck-preview-hint" className="ck-preview-hint">Checkmarks here are only a preview.</p>
    </div>
    {!hasItems && <div className="ck-empty" data-testid="onboarding-empty">
      {raw !== null && !saved && <p className="ck-unreadable">The saved checklist could not be read.</p>}
      <p>No checklist yet. New officers will only see the five handover steps.</p>
      {editable && <button type="button" className="btn btn-primary small" onClick={starter}>Use the Platypus starter</button>}
    </div>}
    <div ref={list} id="onboarding-list" className="ck-list" data-testid="onboarding-list" tabIndex={-1} aria-label="Onboarding items">
      {shown.map(group => <section key={group.when} aria-labelledby={`ck-group-${group.when}`} className="ck-group" data-testid="onboarding-group" data-when={group.when}>
        <h4 id={`ck-group-${group.when}`} className="ck-group-heading">{WHEN_LABEL[group.when]}</h4>
        <ul className="ck-items">
          {group.rows.map(({ item }) => {
            const title = edit?.id === item.id ? edit.title : item.title
            const confirming = editable && confirm === item.id
            return <li key={item.id} data-testid="onboarding-item" data-item-id={item.id}
              className={`ck-item${confirming ? " is-confirming" : ""}${drag.itemId === item.id ? " is-moving" : ""}${drag.target?.when === group.when && drag.target.beforeItemId === item.id ? " is-drop-before" : ""}`}>
              <div className="ck-item-controls" aria-hidden={confirming || undefined}>
                {editable && <button type="button" className="ck-grip" id={handleId(item.id)} aria-label={`Move ${item.title}`} title="Drag or use the arrow keys to move"
                  data-log-name="Move onboarding item" {...drag.handlers(item.id)} onKeyDown={event => moveByKey(event, item.id, group.when)}><span aria-hidden="true">≡</span></button>}
                <label className="ck-check check-label"><input type="checkbox" aria-label={`Preview: ${item.title}`} aria-describedby="ck-preview-hint"
                  data-ui-log="skip" checked={previewTicks.has(item.id)} onChange={event => {
                    const checked = event.target.checked
                    setPreviewTicks(previous => { const next = new Set(previous); if (checked) next.add(item.id); else next.delete(item.id); return next })
                  }} /><span aria-hidden="true" className="ck-check-mark" /></label>
                {editable ? <div className="ck-title">
                  <span className="ck-title-sizer" aria-hidden="true">{title}{"\u200b"}</span>
                  <textarea rows={1} value={title} maxLength={MAX_ITEM_TITLE} aria-label={`Item: ${item.title}`} data-log-name="Onboarding item text"
                    onChange={event => changeTitle(item.id, event.target.value)} onBlur={() => { if (editRef.current?.id === item.id) commitTitle(true) }}
                    onKeyDown={event => {
                      if (event.nativeEvent.isComposing) return
                      if (event.key === "Enter") { event.preventDefault(); commitTitle(true) }
                      if (event.key === "Escape" && editRef.current?.id === item.id) { event.preventDefault(); event.stopPropagation(); stopTimer(); setEdit(null) }
                    }} />
                </div> : <span className="ck-title-read">{title}</span>}
                {item.source && <span className="ck-source rule-id" data-source-id={item.source} title={sourceName(item.source)}>ASU rule</span>}
                {editable ? <>
                  <select id={deadlineId(item.id)} className="ck-deadline" aria-label={`Deadline for ${item.title}`} data-log-name="Onboarding deadline" value={group.when}
                    onChange={event => move(item.id, { when: event.target.value as ChecklistWhen, beforeItemId: null }, deadlineId(item.id))}>
                    {CHECKLIST_WHEN.map(when => <option key={when} value={when}>{WHEN_LABEL[when]}</option>)}
                  </select>
                  <button type="button" id={deleteId(item.id)} className="ck-del" aria-label={`Delete ${item.title}`} title="Delete item" data-log-name="Delete onboarding item"
                    onClick={() => { if (flush()) { setConfirm(item.id); focusLater(cancelId(item.id)) } }}>×</button>
                </> : <span className="ck-deadline">{WHEN_LABEL[group.when]}</span>}
              </div>
              {confirming && <div className="ck-confirm" role="group" aria-label={`Delete “${item.title}”?`} onKeyDown={event => {
                if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); cancelDelete(item.id) }
              }}>
                <span title={item.title}>Delete “{shortTitle(item.title)}”?</span>
                <button type="button" className="btn small btn-primary" onClick={() => remove(item, group.when)}>Delete</button>
                <button type="button" className="btn small" id={cancelId(item.id)} onClick={() => cancelDelete(item.id)}>Cancel</button>
              </div>}
            </li>
          })}
        </ul>
        {editable && <div className={`ck-add-row${drag.target?.when === group.when && drag.target.beforeItemId === null ? " is-drop-before" : ""}`}>
          {adding?.when === group.when
            ? <input id={addId(group.when)} type="text" aria-label={`New item for ${WHEN_LABEL[group.when]}`} placeholder="New item" maxLength={MAX_ITEM_TITLE} value={adding.title}
              onChange={event => setAdding({ when: group.when, title: event.target.value })} onBlur={() => { if (addingRef.current?.when === group.when) commitAdd(false) }}
              onKeyDown={event => {
                if (event.nativeEvent.isComposing) return
                if (event.key === "Enter") { event.preventDefault(); commitAdd(true) }
                if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setAdding(null); focusLater(addId(group.when)) }
              }} />
            : <button type="button" id={addId(group.when)} className="ck-addb" aria-label={`Add item to ${WHEN_LABEL[group.when]}`} onClick={() => {
              if (flush()) { setAdding({ when: group.when, title: "" }); focusLater(addId(group.when)) }
            }}>+ Add item</button>}
        </div>}
      </section>)}
    </div>
    {editable && handoverCopies(state).map(roleId => {
      const officer = state.people.find(person => person.id === state.handoffRoles.find(h => h.roleId === roleId)?.incomingId)
      const name = officer?.name.trim() || "The next officer"
      const role = state.roles.find(r => r.id === roleId)?.displayName
      const changes = copyChanges(state, roleId)
      return <p key={roleId} className="ck-copy" data-testid="onboarding-copy-note" data-role-id={roleId}>
        <span>{name}'s handover ({role}) already has its own copy. Changes here apply to the next person you name.
          {changes > 0 && <> <b>{plural(changes, "change")} not in that copy.</b></>}</span>
        {changes > 0 && <button type="button" className="link ck-copy-b" data-log-name="Update handover copy" onClick={() => updateCopy(roleId, name)}>
          {officer?.name.trim() ? `Update ${name.split(/\s+/)[0]}'s copy too` : "Update that copy too"}
        </button>}
      </p>
    })}
  </section>
}
