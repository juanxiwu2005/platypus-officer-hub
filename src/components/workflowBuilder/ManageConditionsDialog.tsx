import { useEffect, useId, useRef, useState, type DragEvent, type PointerEvent } from "react"
import { createPortal } from "react-dom"
import {
  addCustomCondition, conditionOptions, CUSTOM_QUESTION_PREFIX, MAX_CUSTOM_CONDITIONS, MAX_CUSTOM_CONDITION_LABEL,
  questionSettingsOf, renameCustomCondition, templateQuestions, tidyQuestionLabel, workflowQuestionCatalog,
} from "../../engine/eventQuestions"
import { sameJson } from "../../lib/sameJson"
import { isolateDialog, trapTabKey } from "../../lib/focus"
import type { BuilderPolicy, BuilderSnapshot } from "./model"
import { deleteBuilderCondition, hasFixedCondition } from "./taskCondition"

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
  const dragId = useRef("")
  const touchDrag = useRef<{ id: string; pointer: number; y: number } | null>(null)
  const custom = draft.customConditions ?? []
  const catalog = workflowQuestionCatalog(draft)
  const school = templateQuestions({ kind: policy, steps: [], branches: [] }).school
  const edited = edit && "id" in edit ? custom.find(question => question.id === edit.id) : undefined
  const affected = edited ? draft.steps.filter(step => step.customCond === edited.id) : []
  const fixed = affected.some(step => hasFixedCondition(step, policy))
  const changed = !sameJson(draft, snapshot)

  useEffect(() => {
    const element = dialog.current
    if (!element) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const restore = isolateDialog(element)
    title.current?.focus()
    const keys = (event: KeyboardEvent) => {
      trapTabKey(event, element)
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close.current() }
    }
    document.addEventListener("keydown", keys, true)
    return () => { document.removeEventListener("keydown", keys, true); restore(); opener?.focus() }
  }, [])

  const start = (next: Edit | null, text = "") => {
    setEdit(next); setLabel(text); setReplacement(""); setError("")
    if (!next) title.current?.focus()
  }
  const adjust = (fromId: string, toIndex: number) => {
    const next = questionSettingsOf(draft), index = next.findIndex(row => row.id === fromId)
    if (index < 0 || toIndex < 0 || toIndex >= next.length || index === toIndex) return
    const [item] = next.splice(index, 1)
    next.splice(toIndex, 0, item)
    setDraft({ ...draft, eventQuestionSettings: next })
    setNotice(`${catalog[index].label} moved to position ${toIndex + 1}.`)
  }
  const toggle = (questionId: string, common: boolean) => setDraft({
    ...draft, eventQuestionSettings: questionSettingsOf(draft).map(row => row.id === questionId ? { ...row, common } : row),
  })
  const keep = () => {
    const result = edited ? renameCustomCondition(draft, edited.id, label) : addCustomCondition(draft, label)
    if (result.error) { setError(result.error); return }
    setDraft(result.content)
    setNotice(edited ? "Question renamed." : "Question added.")
    start(null)
  }
  const remove = () => {
    if (!edited || fixed || (affected.length && !replacement)) return
    setDraft(deleteBuilderCondition(draft, policy, edited.id, replacement))
    setNotice("Question removed.")
    start(null)
  }
  const drop = (event: DragEvent<HTMLElement>, index: number) => {
    event.preventDefault()
    adjust(dragId.current, index)
    dragId.current = ""; setTarget("")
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
    touchDrag.current = null; setTarget("")
  }

  return createPortal(<div className="wfl-dialog-backdrop">
    <div ref={dialog} className="wfl-dialog wfb-condition-dialog card form-stack" role="dialog" aria-modal="true" aria-labelledby={id}>
      <h3 ref={title} id={id} tabIndex={-1}>Manage conditions</h3>
      <p>Common questions appear before More conditions when tasks use them. To change the order, drag a handle or use the arrow buttons.</p>
      <button type="button" className="btn small" disabled={custom.length >= MAX_CUSTOM_CONDITIONS || !!edit} onClick={() => start({ kind: "add" })}>Add question</button>
      {!!edit && edit.kind !== "delete" && <div className="form-stack tight" role="group" aria-label={edited ? "Rename question" : "New question"}>
        <label>Question text<input value={label} maxLength={MAX_CUSTOM_CONDITION_LABEL} autoFocus onChange={event => { setLabel(event.target.value); setError("") }} /></label>
        <div className="action-row">
          <button type="button" className="btn small" disabled={!tidyQuestionLabel(label)} onClick={keep}>{edited ? "Save question" : "Add custom question"}</button>
          <button type="button" className="btn small" onClick={() => start(null)}>Cancel</button>
        </div>
      </div>}
      {edit?.kind === "delete" && edited && <div className="form-stack tight" role="group" aria-label="Confirm question deletion">
        <strong>Delete “{edited.label}”?</strong>
        {!!affected.length && <>
          <p>Used by {affected.map(step => step.title).join(", ")}.</p>
          <label>For tasks using this question<select autoFocus value={replacement} onChange={event => setReplacement(event.target.value)}>
            <option value="">Choose what happens</option><option value="always">Always create these tasks</option>
            {conditionOptions(draft).filter(option => option.kind !== "custom" || option.value !== edited.id).map(option =>
              <option key={`${option.kind}:${option.value}`} value={`${option.kind === "standard" ? "condition" : "custom"}:${option.value}`}>{option.label}</option>)}
          </select></label>
        </>}
        <div className="action-row">
          <button type="button" className="btn small wfb-danger" disabled={fixed || (!!affected.length && !replacement)} onClick={remove}>Confirm delete question</button>
          <button type="button" className="btn small" onClick={() => start(null)}>Cancel</button>
        </div>
      </div>}
      {error && <p className="small late-text" role="alert">{error}</p>}
      <ol className="wfb-condition-list" aria-label="Event form questions">{catalog.map((question, index) => {
        const customId = question.id.startsWith(CUSTOM_QUESTION_PREFIX) ? question.id.slice(CUSTOM_QUESTION_PREFIX.length) : null
        const protectedQuestion = !!customId && draft.steps.some(step => step.customCond === customId && hasFixedCondition(step, policy))
        return <li key={question.id} data-condition-id={question.id} className={target === question.id ? "is-drop-target" : undefined}
          onDragOver={event => { if (dragId.current) { event.preventDefault(); event.dataTransfer.dropEffect = "move"; setTarget(question.id) } }}
          onDragLeave={event => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setTarget("") }}
          onDrop={event => drop(event, index)}>
          <span className="wfb-condition-title">{question.label}</span>
          <div className="action-row">
            <span className="wfb-condition-handle" draggable aria-hidden="true" onDragStart={event => {
              dragId.current = question.id; event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", question.id)
            }} onDragEnd={() => { dragId.current = ""; setTarget("") }}
              onPointerDown={event => {
                if (event.pointerType !== "touch") return
                touchDrag.current = { id: question.id, pointer: event.pointerId, y: event.clientY }
                event.currentTarget.setPointerCapture(event.pointerId)
              }}
              onPointerMove={event => { if (touchDrag.current) setTarget(touchPosition(event) ?? "") }}
              onPointerUp={finishTouch} onPointerCancel={() => { touchDrag.current = null; setTarget("") }}>⠿</span>
            <button type="button" className="btn btn-quiet small" aria-label={`Move ${question.label} up`} aria-disabled={index === 0} onClick={() => adjust(question.id, index - 1)}>↑</button>
            <button type="button" className="btn btn-quiet small" aria-label={`Move ${question.label} down`} aria-disabled={index === catalog.length - 1} onClick={() => adjust(question.id, index + 1)}>↓</button>
            <label className="check-label"><input type="checkbox" checked={question.common !== false} aria-label={`Common: ${question.label}`} onChange={event => toggle(question.id, event.target.checked)} /> Common</label>
            {customId && <>
              <button type="button" className="btn btn-quiet small" disabled={!!edit} aria-label={`Rename ${question.label}`} onClick={() => start({ kind: "rename", id: customId }, question.label)}>Rename</button>
              <button type="button" className="btn btn-quiet small" disabled={!!edit || protectedQuestion} aria-label={`Delete ${question.label}`} onClick={() => start({ kind: "delete", id: customId })}>Delete</button>
            </>}
          </div>
        </li>
      })}</ol>
      {notice && <p role="status" className="sr-only">{notice}</p>}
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
