import { useEffect, useId, useRef, useState, type CSSProperties, type DragEvent, type PointerEvent } from "react"
import { createPortal } from "react-dom"
import {
  addCustomCondition, conditionOptions, conditionUsesQuestion, CUSTOM_QUESTION_PREFIX, MAX_CUSTOM_CONDITIONS, MAX_CUSTOM_CONDITION_LABEL,
  questionSettingsOf, renameCustomCondition, templateQuestions, tidyQuestionLabel, workflowQuestionCatalog,
} from "../../engine/eventQuestions"
import { sameJson } from "../../lib/sameJson"
import { isolateDialog, trapTabKey } from "../../lib/focus"
import type { StepCond } from "../../data/types"
import { ConfirmDialog } from "../workflowLibrary/ConfirmDialog"
import type { BuilderPolicy, BuilderSnapshot } from "./model"
import { hasFixedCondition, removeBuilderQuestion, tasksUsingQuestion } from "./taskCondition"

type Edit = { kind: "add" } | { kind: "rename" | "delete"; id: string }

export function ManageConditionsDialog({ snapshot, policy, onChange, onClose }: {
  snapshot: BuilderSnapshot; policy: BuilderPolicy; onChange: (next: BuilderSnapshot) => boolean; onClose: () => void
}) {
  const id = useId()
  const dialog = useRef<HTMLDivElement>(null), title = useRef<HTMLHeadingElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  const [draft, setDraft] = useState(snapshot)
  const [edit, setEdit] = useState<Edit | null>(null)
  const [label, setLabel] = useState("")
  const [replacement, setReplacement] = useState("")
  const [notice, setNotice] = useState("")
  const [error, setError] = useState("")
  const [target, setTarget] = useState("")
  const [dragging, setDragging] = useState<{ id: string; size: number; x: number; y: number; native?: true } | null>(null)
  const [undo, setUndo] = useState<{ before: BuilderSnapshot; removed: BuilderSnapshot } | null>(null)
  const dragId = useRef("")
  const touchDrag = useRef<{ id: string; pointer: number; x: number; y: number; size: number } | null>(null)
  const custom = draft.customConditions ?? []
  const removed = new Set(draft.eventQuestionSettings?.filter(setting => setting.removed).map(setting => setting.id))
  const catalog = workflowQuestionCatalog(draft).filter(question => !removed.has(question.id) || tasksUsingQuestion(draft, policy, question.id).length)
  const school = templateQuestions({ kind: policy, steps: [], branches: [] }).school
  const edited = edit && "id" in edit ? catalog.find(question => question.id === edit.id) : undefined
  const affected = edited ? tasksUsingQuestion(draft, policy, edited.id) : []
  const fixed = affected.some(step => hasFixedCondition(step, policy))
  const changed = !sameJson(draft, snapshot)

  useEffect(() => {
    const element = dialog.current
    if (!element) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const restore = isolateDialog(element)
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = "hidden"
    title.current?.focus()
    const keys = (event: KeyboardEvent) => {
      if ([...document.querySelectorAll('[aria-modal="true"].wfl-dialog')].at(-1) !== element) return
      trapTabKey(event, element)
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close.current() }
    }
    document.addEventListener("keydown", keys, true)
    return () => {
      document.removeEventListener("keydown", keys, true)
      document.body.style.overflow = previousOverflow
      restore()
      opener?.focus()
    }
  }, [])

  const start = (next: Edit | null, text = "") => {
    setEdit(next); setLabel(text); setReplacement(""); setError("")
    if (!next) title.current?.focus()
  }
  const adjust = (fromId: string, toIndex: number) => {
    const sourceIndex = catalog.findIndex(question => question.id === fromId)
    if (sourceIndex < 0 || toIndex < 0 || toIndex >= catalog.length || sourceIndex === toIndex) return
    const next = questionSettingsOf(draft)
    const index = next.findIndex(row => row.id === fromId), destination = next.findIndex(row => row.id === catalog[toIndex].id)
    const [item] = next.splice(index, 1)
    next.splice(destination, 0, item)
    setDraft({ ...draft, eventQuestionSettings: next })
    setNotice(`${catalog[sourceIndex].label} moved to position ${toIndex + 1}.`)
  }
  const toggle = (questionId: string, common: boolean) => setDraft({
    ...draft, eventQuestionSettings: questionSettingsOf(draft).map(row => row.id === questionId ? { ...row, common } : row),
  })
  const keep = () => {
    const result = edited ? renameCustomCondition(draft, edited.id.slice(CUSTOM_QUESTION_PREFIX.length), label) : addCustomCondition(draft, label)
    if (result.error) { setError(result.error); return }
    setDraft(result.content)
    setNotice(edited ? "Question renamed." : "Question added.")
    start(null)
  }
  const remove = () => {
    if (!edited || fixed || (affected.length && !replacement)) return
    const next = removeBuilderQuestion(draft, policy, edited.id, replacement)
    setUndo({ before: draft, removed: next })
    setDraft(next)
    setNotice("Question removed.")
    start(null)
  }
  const finishDrag = () => { dragId.current = ""; touchDrag.current = null; setTarget(""); setDragging(null) }
  const drop = (event: DragEvent<HTMLElement>, index: number) => {
    event.preventDefault()
    adjust(dragId.current, index)
    finishDrag()
  }
  const offset = (index: number) => {
    if (!dragging) return 0
    const from = catalog.findIndex(question => question.id === dragging.id)
    const to = catalog.findIndex(question => question.id === target)
    if (from < index && index <= to) return -dragging.size
    if (to >= 0 && to <= index && index < from) return dragging.size
    return 0
  }
  const touchPosition = (event: PointerEvent<HTMLElement>) => {
    const drag = touchDrag.current
    if (!drag || drag.pointer !== event.pointerId || Math.abs(event.clientY - drag.y) < 6) return
    const row = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-condition-id]")
    return row && dialog.current?.contains(row) ? row.dataset.conditionId : undefined
  }
  const finishTouch = (event: PointerEvent<HTMLElement>) => {
    const drag = touchDrag.current
    if (!drag || drag.pointer !== event.pointerId) return
    const id = touchPosition(event)
    if (id) adjust(drag.id, catalog.findIndex(question => question.id === id))
    finishDrag()
  }

  return createPortal(<div className="wfl-dialog-backdrop">
    <div ref={dialog} className="wfl-dialog wfb-condition-dialog card form-stack" role="dialog" aria-modal="true" aria-labelledby={id}>
      <h3 ref={title} id={id} tabIndex={-1}>Manage conditions</h3>
      <p>Common questions appear before More conditions when tasks use them. To change the order, drag a handle or use the arrow buttons.</p>
      <button type="button" className="btn small" disabled={custom.length >= MAX_CUSTOM_CONDITIONS || !!edit} onClick={() => start({ kind: "add" })}>Add question</button>
      {edit?.kind === "add" && <div className="form-stack tight" role="group" aria-label="New question">
        <label>Question text<input value={label} maxLength={MAX_CUSTOM_CONDITION_LABEL} autoFocus onChange={event => { setLabel(event.target.value); setError("") }} /></label>
        <div className="action-row">
          <button type="button" className="btn small" disabled={!tidyQuestionLabel(label)} onClick={keep}>Add custom question</button>
          <button type="button" className="btn small" onClick={() => start(null)}>Cancel</button>
        </div>
      </div>}
      {edit?.kind === "delete" && edited && <ConfirmDialog title={`Delete “${edited.label}”?`} danger confirmLabel="Confirm delete question" confirmDisabled={fixed || (!!affected.length && !replacement)}
        onConfirm={remove} onCancel={() => start(null)}>
        {!!affected.length && <>
          <p>Used by {affected.map(step => step.title).join(", ")}.</p>
          <label>For tasks using this question<select value={replacement} onChange={event => setReplacement(event.target.value)}>
            <option value="">Choose what happens</option><option value="always">Always create these tasks</option>
            {conditionOptions(draft).filter(option => option.kind === "custom"
              ? `${CUSTOM_QUESTION_PREFIX}${option.value}` !== edited.id
              : !conditionUsesQuestion(option.value as StepCond, edited.id)).map(option =>
              <option key={`${option.kind}:${option.value}`} value={`${option.kind === "standard" ? "condition" : "custom"}:${option.value}`}>{option.label}</option>)}
          </select></label>
        </>}
      </ConfirmDialog>}
      {error && <p className="small late-text" role="alert">{error}</p>}
      <ol className={`wfb-condition-list${dragging ? " is-dragging" : ""}`} aria-label="Event form questions">{catalog.map((question, index) => {
        const custom = question.id.startsWith(CUSTOM_QUESTION_PREFIX)
        const protectedQuestion = tasksUsingQuestion(draft, policy, question.id).some(step => hasFixedCondition(step, policy))
        const rename = edit?.kind === "rename" && edit.id === question.id
        const moving = dragging?.id === question.id ? dragging : undefined
        return <li key={question.id} data-condition-id={question.id}
          onDragOver={event => { if (dragId.current) { event.preventDefault(); event.dataTransfer.dropEffect = "move"; setTarget(question.id) } }}
          onDragLeave={event => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setTarget("") }}
          onDrop={event => drop(event, index)}>
          <div className={`wfb-condition-row${moving?.native ? " is-native-held" : moving ? " is-held" : ""}`} style={{ "--question-x": `${moving?.x ?? 0}px`, "--question-y": `${moving?.y ?? offset(index)}px` } as CSSProperties}>
          {rename ? <div className="wfb-condition-title form-stack tight">
            <label>Question text<input value={label} maxLength={MAX_CUSTOM_CONDITION_LABEL} autoFocus onChange={event => { setLabel(event.target.value); setError("") }} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); keep() } }} /></label>
            <div className="action-row"><button type="button" className="btn small" disabled={!tidyQuestionLabel(label)} onClick={keep}>Save question</button>
              <button type="button" className="btn small" onClick={() => start(null)}>Cancel</button></div>
          </div> : custom ? <button type="button" className="link wfb-condition-title" disabled={!!edit} onClick={() => start({ kind: "rename", id: question.id }, question.label)}>{question.label}</button>
            : <span className="wfb-condition-title">{question.label}</span>}
          <div className="action-row">
            <span className="wfb-condition-handle" draggable aria-hidden="true" onDragStart={event => {
              if (edit) { event.preventDefault(); return }
              const card = event.currentTarget.closest<HTMLElement>(".wfb-condition-row")!
              const rect = card.getBoundingClientRect()
              dragId.current = question.id
              event.dataTransfer.effectAllowed = "move"
              event.dataTransfer.setData("text/plain", question.id)
              event.dataTransfer.setDragImage(card, event.clientX - rect.left, event.clientY - rect.top)
              setDragging({ id: question.id, x: 0, y: 0, size: rect.height, native: true })
            }} onDragEnd={finishDrag}
              onPointerDown={event => {
                if (event.pointerType !== "touch" || edit) return
                const size = event.currentTarget.closest<HTMLElement>(".wfb-condition-row")?.offsetHeight ?? 0
                touchDrag.current = { id: question.id, pointer: event.pointerId, x: event.clientX, y: event.clientY, size }
                event.currentTarget.setPointerCapture(event.pointerId)
              }}
              onPointerMove={event => {
                const held = touchDrag.current, hit = touchPosition(event)
                if (!held || !hit) return
                setDragging({ id: held.id, x: event.clientX - held.x, y: event.clientY - held.y, size: held.size })
                setTarget(hit)
              }}
              onPointerUp={finishTouch} onPointerCancel={finishDrag} onLostPointerCapture={finishDrag}>⠿</span>
            <button type="button" className="btn btn-quiet small" aria-label={`Move ${question.label} up`} aria-disabled={index === 0} onClick={() => adjust(question.id, index - 1)}>↑</button>
            <button type="button" className="btn btn-quiet small" aria-label={`Move ${question.label} down`} aria-disabled={index === catalog.length - 1} onClick={() => adjust(question.id, index + 1)}>↓</button>
            <label className="check-label"><input type="checkbox" checked={question.common !== false} aria-label={`Common: ${question.label}`} onChange={event => toggle(question.id, event.target.checked)} /> Common</label>
            <button type="button" className="btn btn-quiet small wfb-condition-delete" disabled={!!edit || protectedQuestion} aria-label={`Delete ${question.label}`} title={protectedQuestion ? "Used by a fixed or school task" : undefined} onClick={() => start({ kind: "delete", id: question.id })}>Delete</button>
          </div>
          </div>
        </li>
      })}</ol>
      {notice && <p role="status" className="sr-only">{notice}</p>}
      {undo?.removed === draft && <button type="button" className="btn small" onClick={() => { setDraft(undo.before); setUndo(null); setNotice("Question restored.") }}>Undo delete</button>}
      <section aria-labelledby={`${id}-school`}>
        <h4 id={`${id}-school`}>School requirements</h4>
        <p>These questions always appear in the event form.</p>
        <ul className="wfb-condition-school">{school.map(question => <li key={question.id}>{question.label}</li>)}</ul>
      </section>
      <div className="action-row wfl-dialog-actions">
        <button type="button" className="btn btn-primary" disabled={!!edit} onClick={() => { if (!changed || onChange(draft)) onClose(); else setError("Could not save these condition changes.") }}>{changed ? "Save conditions" : "Done"}</button>
        {changed && <button type="button" className="btn" onClick={onClose}>Cancel changes</button>}
      </div>
    </div>
  </div>, document.body)
}
