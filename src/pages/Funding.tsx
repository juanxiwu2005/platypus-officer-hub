import { useId, useState } from "react"
import { useStore } from "../data/store"
import { fmtShort, daysBetween } from "../lib/dates"
import type { Event, FundingAllocation } from "../data/types"
import { BUDGET_SOURCES, budgetFor, formatBudgetAmount, FUNDING_STAGES } from "../engine/eventBudget"
import { PLAN_B } from "../engine/playbooks"
import { fundingDecisionDate } from "../engine/schedule"
import { checkPreflight, EMPTY_PACKAGE, type ApplicationPackage } from "../lib/preflight"
import { callApi } from "../lib/api"
import { sourceName, sourceNames } from "../lib/sourceNames"
import { Chain, Empty } from "../components/ui"
import { can } from "../data/capabilities"

/** Details for one event's funding, shown in the right rail. */
export function FundingDetail({ eventId }: { eventId: string }) {
  const { state } = useStore()
  const event = state.events.find(e => e.id === eventId)
  const budget = event && budgetFor(state, event)
  return event && budget?.allocation ? <FundingCard key={eventId} event={event} budget={budget} allocation={budget.allocation} /> : <Empty>No funding request yet.</Empty>
}

function FundingCard({ event: e, budget, allocation: f }: { event: Event; budget: ReturnType<typeof budgetFor>; allocation: FundingAllocation }) {
  const { state, dispatch } = useStore()
  const editable = can(state, "funding.advance")
  const canEditLines = can(state, "budget.edit")
  const canAdvance = editable && canEditLines && !!budget.nextStage
  const at = FUNDING_STAGES.findIndex(stage => stage.id === budget.stage)
  const advanceHint = useId()
  const source = BUDGET_SOURCES.find(option => option.id === budget.source)?.label
  const [pack, setPack] = useState<ApplicationPackage>(() => ({ ...EMPTY_PACKAGE, amount: budget.requestedForApplication, attendees: e.headcount, ...f.application }))
  const [result, setResult] = useState<ReturnType<typeof checkPreflight> | null>(null), [label, setLabel] = useState("")
  const decision = fundingDecisionDate(state, e.id), remaining = Math.max(0, f.amount - (f.spent ?? 0))
  const lateSpend = f.spendBy && daysBetween(state.today, f.spendBy) <= 14 && remaining > 0 && at >= 1
  const patch = (key: keyof ApplicationPackage, value: string | number | boolean) => setPack({ ...pack, [key]: value })
  async function check() { dispatch({ type: "fundingPackage", eventId: e.id, application: pack }); try { await callApi("/preflight", pack); setLabel("Checked by the server and the rule book.") } catch { setLabel("Checked locally against R11 and R12.") } setResult(checkPreflight(pack)) }
  return <section className="form-stack funding-detail" aria-label={`Funding for ${e.name}`}>
    <h2>{e.name}</h2>
    <p className="small muted">{source} · {formatBudgetAmount(budget.requestedForApplication)} requested · {formatBudgetAmount(f.amount)} allocated</p>
    <Chain label={e.name + " funding stages"} stops={FUNDING_STAGES.map(({ label: stage }, i) => ({ key: stage, label: stage, state: i < at ? "done" : i === at ? "now" : "todo", hint: <><b>{stage}</b><span className="hc-line">{i < at ? "Done" : i === at ? "Current" : "Later"}</span></> }))} />
    <button className="btn btn-primary" disabled={!canAdvance} aria-describedby={advanceHint} onClick={() => dispatch({ type: "advanceFunding", eventId: e.id, expectedStage: budget.stage })}>Confirm current step complete</button>
    <p className="small muted" id={advanceHint}>{!budget.applicationLines.length ? "Add a budget line for this funding source before advancing."
      : !budget.nextStage ? "All application stages are recorded."
        : !canEditLines ? "Advancing these lines needs budget editing permission."
          : "Updates these budget lines to " + budget.nextStage.label + "."}</p>
    <div className="kv">
      <label htmlFor="f-amt">Allocated amount ($)</label><input id="f-amt" type="number" min="0" value={f.amount} disabled={!editable} onChange={x => dispatch({ type: "fundingAmount", eventId: e.id, amount: Number(x.target.value) })} />
      <label htmlFor="f-spent">Spent so far ($)</label><input id="f-spent" type="number" min="0" max={f.amount} value={f.spent ?? 0} disabled={!editable} onChange={x => dispatch({ type: "fundingSpend", eventId: e.id, spent: Number(x.target.value) })} />
      <label htmlFor="f-by">Spend-by date · confirmed by you</label><input id="f-by" type="date" value={f.spendBy ?? ""} disabled={!editable} onChange={x => dispatch({ type: "fundingSpendBy", eventId: e.id, date: x.target.value })} />
    </div>
    <progress value={f.spent ?? 0} max={f.amount || 1} aria-label="Funding used" />
    <p className="small">${remaining.toLocaleString()} left{f.spendBy ? ` · spend by ${fmtShort(f.spendBy)}` : ""}{decision ? ` · Plan B decision ${fmtShort(decision)}` : ""}</p>
    {lateSpend && <p role="status" className="warn-text small">{f.spendBy! < state.today ? "Spend-by date has passed" : "Spend-by date is within 14 days"} with money unspent. Check with the funding office.</p>}
    {decision && state.today >= decision && at < 1 && <aside className="plan-b"><h3>Funding is still unapproved · review Plan B</h3>{PLAN_B.map(b => <p key={b.id}><b>{b.label}</b> · {b.when}</p>)}<p className="small muted">Choose with the president; nothing changes automatically.</p></aside>}
    <details className="more"><summary>Pre-submission check · {sourceNames(["R11", "R12"]).join(" · ")}</summary><fieldset disabled={!editable} className="form-stack"><label><input type="checkbox" checked={pack.flyer} onChange={x => patch("flyer", x.target.checked)} /> Event flyer attached</label><label>Public purpose<input value={pack.publicPurpose} onChange={x => patch("publicPurpose", x.target.value)} /></label><label>Invoice addressed to<input value={pack.invoiceTo} onChange={x => patch("invoiceTo", x.target.value)} /></label><label><input type="checkbox" checked={pack.reimbursement} onChange={x => patch("reimbursement", x.target.checked)} /> Reimbursement request</label><label>Request amount ($)<input type="number" min="0" value={pack.amount} onChange={x => patch("amount", Number(x.target.value))} /></label><label><input type="checkbox" checked={pack.amazon} onChange={x => patch("amazon", x.target.checked)} /> Amazon purchase</label><label>Total meal cost ($)<input type="number" min="0" value={pack.mealCost} onChange={x => patch("mealCost", Number(x.target.value))} /></label><label>Meal attendees (estimate only)<input type="number" min="0" step="1" value={pack.attendees} onChange={x => patch("attendees", Number(x.target.value))} /></label><label><input type="checkbox" checked={pack.businessMealsForm} onChange={x => patch("businessMealsForm", x.target.checked)} /> Business Meals Form attached</label><label><input type="checkbox" checked={pack.attendanceList} onChange={x => patch("attendanceList", x.target.checked)} /> Attendance list attached</label><p className="small muted">Use these amounts to check the application. Changing them here keeps the budget lines as they are. Record only whether a list is attached. Never upload names.</p><button type="button" className="btn" onClick={check}>Check before submitting</button></fieldset>{result && <div data-testid="preflight-result"><p className="small muted">{label}</p><b>{result.ready ? "Checklist complete · office review still required" : "Resolve these items before submitting"}</b>{result.issues.map(i => <p key={i.field}><a href={result.rules.find(r => r.id === i.ruleId)!.sources[0].url} target="_blank" rel="noreferrer" data-source-id={i.ruleId}>[{sourceName(i.ruleId)}]</a> {i.text}</p>)}</div>}</details>
  </section>
}
