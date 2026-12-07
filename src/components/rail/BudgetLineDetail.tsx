import { useEffect, useRef, useState, type FormEvent } from "react"
import { blockedReason, can } from "../../data/capabilities"
import { SAVE_MESSAGES, useStore } from "../../data/store"
import type { BudgetLineItem, Event } from "../../data/types"
import { BUDGET_CATEGORIES, BUDGET_SOURCES, BUDGET_STATUSES, budgetLinesFor, NEW_BUDGET_LINE, formatBudgetAmount } from "../../engine/eventBudget"
import { Empty } from "../ui"
import { useRail } from "./RailContext"

type LineFields = Omit<BudgetLineItem, "id">
type Draft = Omit<LineFields, "quantity" | "pricePerUnit"> & { quantity: string; pricePerUnit: string }

function toDraft(line: LineFields): Draft {
  return { item: line.item, quantity: String(line.quantity), pricePerUnit: String(line.pricePerUnit), category: line.category, source: line.source, status: line.status }
}

function editedFields(next: LineFields, original: LineFields): Partial<LineFields> {
  const patch: Partial<LineFields> = {}
  if (next.item !== original.item) patch.item = next.item
  if (next.quantity !== original.quantity) patch.quantity = next.quantity
  if (next.pricePerUnit !== original.pricePerUnit) patch.pricePerUnit = next.pricePerUnit
  if (next.category !== original.category) patch.category = next.category
  if (next.source !== original.source) patch.source = next.source
  if (next.status !== original.status) patch.status = next.status
  return patch
}

export default function BudgetLineDetail({ eventId, lineId }: { eventId: string; lineId?: string }) {
  const { state } = useStore()
  const event = state.events.find(e => e.id === eventId)
  if (!event) return <Empty>This event no longer exists.</Empty>
  const line = lineId ? budgetLinesFor(state, event).find(item => item.id === lineId) : undefined
  if (lineId && !line) return <Empty>This budget line no longer exists.</Empty>
  if (!can(state, "budget.edit")) return <Empty>{blockedReason(state, "budget.edit")}</Empty>
  return <BudgetLineForm event={event} line={line} />
}

function BudgetLineForm({ event, line }: { event: Event; line?: BudgetLineItem }) {
  const { tryDispatch, saveProblem } = useStore()
  const { closeDetail } = useRail()
  const [original] = useState<LineFields>(() => line ?? { ...NEW_BUDGET_LINE, item: "" })
  const [draft, setDraft] = useState(() => toDraft(original))
  const [error, setError] = useState("")
  const [confirmDelete, setConfirmDelete] = useState(false)
  const itemInput = useRef<HTMLInputElement>(null)
  const keepButton = useRef<HTMLButtonElement>(null)
  const deleteButton = useRef<HTMLButtonElement>(null)
  const completed = useRef(false)
  useEffect(() => { itemInput.current?.focus() }, [])
  useEffect(() => { if (confirmDelete) keepButton.current?.focus() }, [confirmDelete])

  const change = (patch: Partial<Draft>) => { setDraft(value => ({ ...value, ...patch })); setError("") }
  const recordFailure = () => {
    const problem = saveProblem()
    setError(problem === "other-tab" ? SAVE_MESSAGES.otherTab : problem === "storage" ? SAVE_MESSAGES.storage : "This line item could not be saved.")
  }

  const save = (e: FormEvent) => {
    e.preventDefault()
    if (completed.current || confirmDelete) return
    const item = draft.item.trim()
    if (!item && (!line || original.item.trim())) {
      setError("Enter an item name.")
      itemInput.current?.focus()
      return
    }
    const next = { ...draft, item, quantity: Number(draft.quantity), pricePerUnit: Number(draft.pricePerUnit) }
    if (line) {
      const patch = editedFields(next, original)
      if (Object.keys(patch).length && !tryDispatch({ type: "budgetLineUpdate", eventId: event.id, id: line.id, patch })) return recordFailure()
    } else if (!tryDispatch({ type: "budgetLineAdd", eventId: event.id, initial: next })) return recordFailure()
    completed.current = true
    closeDetail()
  }

  const remove = () => {
    if (!line || completed.current) return
    if (!tryDispatch({ type: "budgetLineDelete", eventId: event.id, id: line.id })) return recordFailure()
    completed.current = true
    closeDetail()
    requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('[data-testid="budget-line-add"]')?.focus())
  }

  return <section className="budget-line-detail" aria-labelledby="budget-line-title" data-testid="budget-line-detail">
    <header className="event-detail-head"><h2 id="budget-line-title">{line ? "Edit line item" : "Add line item"}</h2></header>
    <p className="small muted">{event.name}</p>
    <form className="form-stack" onSubmit={save}>
      <label className="field"><span>Item</span><input ref={itemInput} value={draft.item} required={!line || !!original.item.trim()} maxLength={120} onChange={e => change({ item: e.target.value })} /></label>
      <label className="field"><span>Category</span><select value={draft.category} onChange={e => change({ category: e.target.value as Draft["category"] })}>{BUDGET_CATEGORIES.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}</select></label>
      <div className="budget-line-amounts">
        <label className="field"><span>Quantity</span><input type="number" inputMode="decimal" required min="0" max="100000" step="any" value={draft.quantity} onChange={e => change({ quantity: e.target.value })} /></label>
        <label className="field"><span>Unit price ($)</span><input type="number" inputMode="decimal" required min="0" max="1000000" step="any" value={draft.pricePerUnit} onChange={e => change({ pricePerUnit: e.target.value })} /></label>
      </div>
      <p className="small">Line total <strong>{formatBudgetAmount(Number(draft.quantity) * Number(draft.pricePerUnit))}</strong></p>
      <label className="field"><span>Funding source</span><select value={draft.source} onChange={e => change({ source: e.target.value as Draft["source"] })}>{BUDGET_SOURCES.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}</select></label>
      <label className="field"><span>Status</span><select value={draft.status} onChange={e => change({ status: e.target.value as Draft["status"] })}>{BUDGET_STATUSES.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}</select></label>
      {error && <p className="small late-text" role="alert">{error}</p>}
      {confirmDelete ? <div className="event-confirm" role="group" aria-label="Delete line item">
        <strong>Delete {line?.item || "this line item"}?</strong>
        <div className="action-row">
          <button ref={keepButton} type="button" className="btn" onClick={() => { setConfirmDelete(false); setError(""); requestAnimationFrame(() => deleteButton.current?.focus()) }}>Keep item</button>
          <button type="button" className="btn btn-danger" onClick={remove}>Delete</button>
        </div>
      </div> : <div className="action-row">
        <button type="submit" className="btn btn-primary">{line ? "Save changes" : "Add item"}</button>
        <button type="button" className="btn" onClick={closeDetail}>Cancel</button>
        {line && <button ref={deleteButton} type="button" className="btn btn-quiet" onClick={() => { setConfirmDelete(true); setError("") }}>Delete line item</button>}
      </div>}
    </form>
  </section>
}
