import type { Event } from "../data/types"
import { useStore } from "../data/store"
import { BUDGET_CATEGORIES, BUDGET_SOURCES, BUDGET_STATUSES, budgetTotal, formatBudgetAmount, lineTotal } from "../engine/eventBudget"
import { Bts, BtsRow } from "./Bts"
import { useRail } from "./rail/RailContext"
import { can } from "../data/capabilities"

export function EventBudget({ event }: { event: Event }) {
  const { state, dispatch } = useStore()
  const rail = useRail()
  const funding = state.funding.find(record => record.eventId === event.id)
  const canStartFunding = can(state, "funding.advance")
  const lines = event.budgetItems ?? []
  const editable = can(state, "budget.edit")
  return <section className="card event-budget" data-testid="event-budget">
    <div className="toolbar">
      <h3>Line items</h3>
      {editable && <button type="button" className="btn btn-primary small" data-testid="budget-line-add" onClick={() => rail.show({ kind: "budgetLine", eventId: event.id })}>+ Add line item</button>}
    </div>
    {event.funding !== "none" && <div className="action-row">
      <button type="button" className="btn small" disabled={!funding && !canStartFunding} onClick={() => {
        if (!funding) dispatch({ type: "startFunding", eventId: event.id })
        rail.show({ kind: "funding", eventId: event.id })
      }}>{funding ? "Funding application" : "Start funding application"}</button>
    </div>}
    <div className="tbl-wrap event-budget-scroll" data-testid="event-budget-scroll">
      <table className="tbl event-budget-table" aria-label="Budget line items">
        <thead><tr><th>Item</th><th>Category</th><th className="num">Qty</th><th className="num">Unit price</th><th className="num">Total price</th><th>Source</th><th>Status</th></tr></thead>
        <tbody>{lines.map(line => {
          const name = line.item || "Untitled line item"
          return <tr key={line.id}>
            <td>{editable ? <button type="button" className="btn btn-quiet small budget-item-name" aria-label={`Edit ${name}`} onClick={() => rail.show({ kind: "budgetLine", eventId: event.id, lineId: line.id })}>{name}</button> : <span className="budget-item-name">{name}</span>}</td>
            <td>{BUDGET_CATEGORIES.find(option => option.id === line.category)?.label ?? line.category}</td>
            <td className="num">{line.quantity}</td>
            <td className="num">{formatBudgetAmount(line.pricePerUnit)}</td>
            <td className="num">{formatBudgetAmount(lineTotal(line))}</td>
            <td>{BUDGET_SOURCES.find(option => option.id === line.source)?.label ?? line.source}</td>
            <td>{BUDGET_STATUSES.find(option => option.id === line.status)?.label ?? line.status}</td>
          </tr>
        })}</tbody>
        <tfoot><tr><th colSpan={4}>Total requested</th><th className="num">{formatBudgetAmount(budgetTotal(lines))}</th><td colSpan={2} /></tr></tfoot>
      </table>
    </div>
    {!lines.length && <p className="small muted">No line items yet.</p>}
    <BtsRow><Bts label="Budget progress">Line-item status is the sole completion source for the finance steps in this event’s Flow. Food Exception Permit applies only to Food items.</Bts><Bts label="Calculation">Each Total Price is Quantity × Price per Unit; requested is the sum of every line item.</Bts></BtsRow>
  </section>
}
