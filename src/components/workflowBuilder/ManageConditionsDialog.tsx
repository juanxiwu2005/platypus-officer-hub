import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent } from "react"
import { createPortal } from "react-dom"
import {
  addCustomCondition, CUSTOM_QUESTION_PREFIX, MAX_CUSTOM_CONDITIONS, MAX_CUSTOM_CONDITION_LABEL,
  questionSettingsOf, renameCustomCondition, templateQuestions, tidyQuestionLabel, workflowQuestionCatalog, type Question,
} from "../../engine/eventQuestions"
import { sameJson } from "../../lib/sameJson"
import { isolateDialog, trapTabKey } from "../../lib/focus"
import { lockPageScroll } from "../../lib/scrollLock"
import { ConfirmDialog } from "../workflowLibrary/ConfirmDialog"
import type { BuilderPolicy, BuilderSnapshot } from "./model"
import { deleteQuestion, fixedQuestionTasks, keptConditionTasks, questionTasks, restoreQuestion } from "./taskCondition"
import { dragOffsets, dropIndex, moveItem, type RowBox } from "./conditionDrag"

interface Drag { id: string; pointer: number; startY: number; scroll: number; dy: number; index: number; target: number; rows: RowBox[] }
interface Undo { before: BuilderSnapshot; id: string; message: string }

const ALWAYS = "always"
const customIdOf = (question: Question) => question.id.startsWith(CUSTOM_QUESTION_PREFIX) ? question.id.slice(CUSTOM_QUESTION_PREFIX.length) : null
/** The task condition that asks the same question: a built-in question's id is also the id of its condition. */
const replacementFor = (question: Question) => { const customId = customIdOf(question); return customId ? `custom:${customId}` : `condition:${question.id}` }
const tasksText = (count: number) => `${count} task${count === 1 ? "" : "s"}`
const keepText = (count: number) => `${count === 1 ? "keeps its" : "keep their"} other condition`
const trashIcon = <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>

export function ManageConditionsDialog({ snapshot, policy, onChange, onClose }: {
  snapshot: BuilderSnapshot; policy: BuilderPolicy; onChange: (next: BuilderSnapshot) => boolean; onClose: () => void
}) {
  const id = useId()
  const dialog = useRef<HTMLDivElement>(null), title = useRef<HTMLHeadingElement>(null), body = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLOListElement>(null), undoButton = useRef<HTMLButtonElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  const [draft, setDraft] = useState(snapshot)
  const [adding, setAdding] = useState(false)
  const [label, setLabel] = useState("")
  const [renaming, setRenaming] = useState<{ id: string; value: string } | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)
  const [replacement, setReplacement] = useState(ALWAYS)
  const [undo, setUndo] = useState<Undo | null>(null)
  const [notice, setNotice] = useState("")
  const [error, setError] = useState("")
  const [drag, setDragState] = useState<Drag | null>(null)
  const dragRef = useRef<Drag | null>(null)
  const setDrag = (next: Drag | null) => { dragRef.current = next; setDragState(next) }
  const focusAfter = useRef<string | null>(null)
  const custom = draft.customConditions ?? []
  const users = (question: Question) => questionTasks(draft, policy, question.id)
  // A deleted built-in question stays hidden unless a task uses it again: the event form then asks it, so it is listed.
  const catalog = workflowQuestionCatalog(draft).filter(question => !question.removed || users(question).length > 0)
  const school = templateQuestions({ kind: policy, steps: [], branches: [] }).school
  const changed = !sameJson(draft, snapshot)
  const target = deleting ? catalog.find(question => question.id === deleting) : undefined
  const affected = target ? users(target) : []
  const fixed = target ? fixedQuestionTasks(draft, policy, target.id) : []
  // A task has room for one condition of each kind, so one that has another condition of its own keeps it.
  const kept = target && !fixed.length ? keptConditionTasks(draft, policy, target.id, replacement) : []
  const offsets = drag ? dragOffsets(drag.rows, drag.index, drag.target, drag.dy) : null

  useEffect(() => {
    const element = dialog.current
    if (!element) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const restore = isolateDialog(element)
    // The page behind stays put: wheel and touch scrolling belong to the dialog while it is open.
    const unlock = lockPageScroll()
    title.current?.focus()
    const keys = (event: KeyboardEvent) => {
      // A confirmation opened on top handles its own keys.
      if ([...document.querySelectorAll("[aria-modal='true'].wfl-dialog")].at(-1) !== element) return
      trapTabKey(event, element)
      if (event.key !== "Escape") return
      if (dragRef.current) { event.preventDefault(); event.stopPropagation(); dragRef.current = null; setDragState(null); return }
      // A name or new-question field cancels its own edit on Escape.
      if (event.target instanceof HTMLElement && event.target.closest("[data-inline-edit]")) return
      event.preventDefault(); event.stopPropagation()
      close.current()
    }
    document.addEventListener("keydown", keys, true)
    return () => { document.removeEventListener("keydown", keys, true); unlock(); restore(); opener?.focus() }
  }, [])

  useEffect(() => {
    const focus = focusAfter.current
    if (!focus) return
    focusAfter.current = null
    if (focus === "undo") { undoButton.current?.focus(); return }
    const row = [...dialog.current?.querySelectorAll<HTMLElement>("[data-condition-id]") ?? []].find(item => item.dataset.conditionId === focus)
    row?.querySelector<HTMLElement>("[data-focus-name]")?.focus()
  })

  /** Any edit other than a delete ends the chance to undo that delete, so Undo never reverts more than it says. */
  const update = (next: BuilderSnapshot) => { setDraft(next); setUndo(null) }
  const move = (from: number, to: number) => {
    if (from === to || to < 0 || to >= catalog.length) return
    const settings = questionSettingsOf(draft)
    const at = (questionId: string) => settings.findIndex(row => row.id === questionId)
    update({ ...draft, eventQuestionSettings: moveItem(settings, at(catalog[from].id), at(catalog[to].id)) })
    setNotice(`${catalog[from].label} moved to position ${to + 1}.`)
  }
  const toggle = (questionId: string, common: boolean) => update({
    ...draft, eventQuestionSettings: questionSettingsOf(draft).map(row => row.id === questionId ? { ...row, common } : row),
  })
  const stopAdding = () => { setAdding(false); setLabel(""); setError("") }
  const add = () => {
    const restored = restoreQuestion(draft, label)
    // At the limit, Add question still restores a deleted built-in question by its name.
    const result = restored ? { content: restored, error: null }
      : custom.length >= MAX_CUSTOM_CONDITIONS ? { content: draft, error: `You can add up to ${MAX_CUSTOM_CONDITIONS} questions of your own. Delete one first.` }
        : addCustomCondition(draft, label)
    if (result.error) { setError(result.error); return }
    update(result.content)
    setNotice(restored ? "Question restored." : "Question added.")
    stopAdding()
  }
  const saveName = (fromKeyboard: boolean) => {
    if (!renaming) return
    const question = catalog.find(item => customIdOf(item) === renaming.id)
    if (fromKeyboard && question) focusAfter.current = question.id
    if (!question || tidyQuestionLabel(renaming.value) === question.label) { setRenaming(null); setError(""); return }
    const result = renameCustomCondition(draft, renaming.id, renaming.value)
    if (result.error) {
      setError(result.error)
      // Enter keeps the field open to fix the name; leaving the field drops the invalid name.
      if (fromKeyboard) focusAfter.current = null
      else setRenaming(null)
      return
    }
    update(result.content)
    setNotice("Question renamed.")
    setRenaming(null); setError("")
  }
  const nameKeys = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") { event.preventDefault(); saveName(true) }
    if (event.key === "Escape") {
      event.preventDefault()
      focusAfter.current = catalog.find(item => customIdOf(item) === renaming?.id)?.id ?? null
      setRenaming(null); setError("")
    }
  }
  const confirmDelete = () => {
    if (!target || fixed.length) return
    const moving = affected.length - kept.length
    const moved = replacement === ALWAYS ? `${moving === 1 ? "applies" : "apply"} to every event` : `now ${moving === 1 ? "uses" : "use"} “${catalog.find(question => replacementFor(question) === replacement)?.label ?? "another question"}”`
    const message = `Deleted “${target.label}”.${moving ? ` ${tasksText(moving)} ${moved}.` : ""}${kept.length ? ` ${tasksText(kept.length)} ${keepText(kept.length)}.` : ""}`
    setUndo({ before: draft, id: target.id, message })
    setDraft(deleteQuestion(draft, policy, target.id, replacement))
    setDeleting(null); setNotice(message)
    focusAfter.current = "undo"
  }
  const undoDelete = () => {
    if (!undo) return
    setDraft(undo.before); setUndo(null)
    setNotice("Delete undone.")
    focusAfter.current = undo.id
  }

  const startDrag = (event: PointerEvent<HTMLElement>, index: number) => {
    if (event.button !== 0 || dragRef.current || !list.current || renaming) return
    event.preventDefault()
    event.currentTarget.setPointerCapture?.(event.pointerId)
    const rows = [...list.current.children].map(item => { const box = item.getBoundingClientRect(); return { top: box.top, height: box.height } })
    setDrag({ id: catalog[index].id, pointer: event.pointerId, startY: event.clientY, scroll: body.current?.scrollTop ?? 0, dy: 0, index, target: index, rows })
  }
  const moveDrag = (event: PointerEvent<HTMLElement>) => {
    const current = dragRef.current
    if (!current || current.pointer !== event.pointerId) return
    const scroller = body.current
    if (scroller && scroller.scrollHeight > scroller.clientHeight) {
      // Near the top or bottom edge a long list scrolls, so a row can reach any place.
      const box = scroller.getBoundingClientRect(), edge = 40
      if (event.clientY > box.bottom - edge) scroller.scrollTop += 12
      else if (event.clientY < box.top + edge) scroller.scrollTop -= 12
    }
    const dy = event.clientY - current.startY + (scroller?.scrollTop ?? 0) - current.scroll
    setDrag({ ...current, dy, target: dropIndex(current.rows, current.index, dy) })
  }
  const endDrag = (event: PointerEvent<HTMLElement>, drop: boolean) => {
    const current = dragRef.current
    if (!current || current.pointer !== event.pointerId) return
    // Rows animate only while sorting, so they take their new places at once instead of sliding back out of the gap.
    setDrag(null)
    if (drop) move(current.index, current.target)
  }

  const row = (question: Question, index: number) => {
    const customId = customIdOf(question)
    const offset = offsets?.[index] ?? 0
    return <li key={question.id} data-condition-id={question.id} className={drag?.id === question.id ? "is-dragging" : undefined}
      style={{ "--wfb-drag-y": `${offset}px` } as CSSProperties}>
      <span className="wfb-condition-handle" data-drag-handle aria-hidden="true" title="Drag to reorder"
        onPointerDown={event => startDrag(event, index)} onPointerMove={moveDrag}
        onPointerUp={event => endDrag(event, true)} onPointerCancel={event => endDrag(event, false)}
        onLostPointerCapture={event => endDrag(event, false)}>⠿</span>
      {customId && renaming?.id === customId
        ? <input className="wfb-condition-name-input" data-inline-edit aria-label={`Name of ${question.label}`} value={renaming.value} maxLength={MAX_CUSTOM_CONDITION_LABEL} autoFocus
          onChange={event => { setRenaming({ id: customId, value: event.target.value }); setError("") }}
          onKeyDown={nameKeys} onBlur={() => saveName(false)} />
        : customId
          ? <button type="button" className="wfb-condition-name" data-focus-name aria-label={`Rename ${question.label}`} title="Click to rename"
            onClick={() => { setRenaming({ id: customId, value: question.label }); setError("") }}>{question.label}</button>
          : <span className="wfb-condition-name" data-focus-name tabIndex={-1}>{question.label}</span>}
      <button type="button" className="btn btn-quiet small icon-btn wfb-condition-up" aria-label={`Move ${question.label} up`} aria-disabled={index === 0} onClick={() => move(index, index - 1)}>↑</button>
      <button type="button" className="btn btn-quiet small icon-btn wfb-condition-down" aria-label={`Move ${question.label} down`} aria-disabled={index === catalog.length - 1} onClick={() => move(index, index + 1)}>↓</button>
      <label className="check-label"><input type="checkbox" checked={question.common !== false} aria-label={`Common: ${question.label}`} onChange={event => toggle(question.id, event.target.checked)} /> Common</label>
      <button type="button" className="btn btn-quiet small icon-btn wfb-condition-delete" aria-label={`Delete ${question.label}`} title="Delete"
        onClick={() => { setDeleting(question.id); setReplacement(ALWAYS); setError("") }}>{trashIcon}</button>
    </li>
  }

  return createPortal(<div className="wfl-dialog-backdrop">
    <div ref={dialog} className="wfl-dialog wfb-condition-dialog card" role="dialog" aria-modal="true" aria-labelledby={id} aria-describedby={`${id}-help`}>
      <header className="wfb-condition-head">
        <h3 ref={title} id={id} tabIndex={-1}>Manage conditions</h3>
        <p id={`${id}-help`}>The event form asks these questions when a task needs them; Common ones show first. Drag a row or use the arrows to reorder. Click a question you added to rename it.</p>
      </header>
      <div ref={body} className="wfb-condition-body">
        {adding
          ? <div className="wfb-condition-add" role="group" aria-label="New question">
            <label>Question text<input value={label} maxLength={MAX_CUSTOM_CONDITION_LABEL} autoFocus data-inline-edit
              onChange={event => { setLabel(event.target.value); setError("") }}
              onKeyDown={event => {
                if (event.key === "Enter" && tidyQuestionLabel(label)) { event.preventDefault(); add() }
                if (event.key === "Escape") { event.preventDefault(); stopAdding() }
              }} /></label>
            <button type="button" className="btn small btn-primary" disabled={!tidyQuestionLabel(label)} onClick={add}>Add custom question</button>
            <button type="button" className="btn small" onClick={stopAdding}>Cancel</button>
          </div>
          : <button type="button" className="btn small wfb-condition-add-button" onClick={() => { setAdding(true); setError("") }}>Add question</button>}
        {error && <p className="small late-text" role="alert">{error}</p>}
        <ol ref={list} className={`wfb-condition-list${drag ? " is-sorting" : ""}`} aria-label="Event form questions">{catalog.map(row)}</ol>
        <section className="wfb-condition-school" aria-labelledby={`${id}-school`}>
          <h4 id={`${id}-school`}>School requirements</h4>
          <p>The school requires these questions, so every event form asks them.</p>
          <ul>{school.map(question => <li key={question.id}>{question.label}</li>)}</ul>
        </section>
      </div>
      {undo && <div className="wfb-condition-undo">
        <span>{undo.message}</span>
        <button ref={undoButton} type="button" className="btn small" onClick={undoDelete}>Undo</button>
      </div>}
      <p role="status" className="sr-only">{notice}</p>
      <div className="action-row wfl-dialog-actions">
        <button type="button" className="btn btn-primary" disabled={adding} onClick={() => { if (!changed || onChange(draft)) onClose(); else setError("Could not save these condition changes.") }}>{changed ? "Save conditions" : "Done"}</button>
        {changed && <button type="button" className="btn" onClick={onClose}>Cancel changes</button>}
      </div>
    </div>
    {target && <ConfirmDialog title={`Delete “${target.label}”?`} danger cancelLabel={fixed.length ? "Close" : "Cancel"}
      confirmLabel={fixed.length ? undefined : "Delete question"} onConfirm={confirmDelete} onCancel={() => setDeleting(null)}
      message={fixed.length
        ? `This question can't be deleted. The school or this workflow requires ${fixed.map(step => step.title).join(", ")}, which ${fixed.length === 1 ? "uses" : "use"} it.`
        : affected.length ? `${tasksText(affected.length)} ${affected.length === 1 ? "uses" : "use"} this question: ${affected.map(step => step.title).join(", ")}.`
          : "No task uses this question. You can undo this until you save."}>
      {!fixed.length && !!affected.length && <div className="form-stack tight">
        <label>For tasks using this question<select value={replacement} onChange={event => setReplacement(event.target.value)}>
          <option value={ALWAYS}>No condition: create them for every event</option>
          {catalog.filter(question => question.id !== target.id).map(question =>
            <option key={question.id} value={replacementFor(question)}>Move to “{question.label}”</option>)}
        </select></label>
        {!!kept.length && <p className="small">{kept.map(step => step.title).join(", ")} {kept.length === 1 ? "keeps its" : "keep their"} other condition instead.</p>}
        <p className="small muted">You can undo this until you save.</p>
      </div>}
    </ConfirmDialog>}
  </div>, document.body)
}
