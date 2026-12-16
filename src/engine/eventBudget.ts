import { stableJson } from "../lib/sameJson"
import type { BudgetCategory, BudgetItemStatus, BudgetLineItem, BudgetSource, DemoState, Event, Funding, FundingAllocation, FundingStage, Node } from "../data/types"

export const BUDGET_CATEGORIES: { id: BudgetCategory; label: string }[] = [
  { id: "general", label: "General" }, { id: "food", label: "Food" }, { id: "speaker", label: "Speaker" }, { id: "travel", label: "Travel" },
]
export const BUDGET_SOURCES: { id: BudgetSource; label: string }[] = [
  { id: "usg", label: "USG" }, { id: "college", label: "College Funding" }, { id: "organization", label: "Organization Funding" }, { id: "sponsor", label: "Sponsor" }, { id: "none", label: "None" },
]

export const BUDGET_STATUSES: { id: BudgetItemStatus; label: string }[] = [
  { id: "not_started", label: "Not Started" }, { id: "food_exception_permit", label: "Food Exception Permit" }, { id: "quote_gather", label: "Quote Gather" }, { id: "budget_request", label: "Budget Request" }, { id: "budget_approval", label: "Budget Approved" }, { id: "purchase_request", label: "Purchase Request" }, { id: "purchase_approval", label: "Purchase Approved" }, { id: "order_placed", label: "Order Placed" }, { id: "invoice", label: "Invoice" }, { id: "attendance_submit", label: "Attendance Submit" }, { id: "paid_reimbursed", label: "Paid or Reimbursed" }, { id: "finance_record", label: "Finance Record" },
]
const ORDER = new Map(BUDGET_STATUSES.map(({ id }, index) => [id, index]))
export const FINANCE_BUDGET_STEPS: Record<string, BudgetItemStatus | "has_items"> = { budget: "has_items", foodCompliance: "food_exception_permit", quotes: "quote_gather", budgetRequest: "budget_request", budgetApproval: "budget_approval", purchaseRequest: "purchase_request", purchaseApproval: "purchase_approval", orderPlaced: "order_placed", invoice: "invoice", attendance: "attendance_submit", spending: "paid_reimbursed", financeRecord: "finance_record" }

export const NEW_BUDGET_LINE: Omit<BudgetLineItem, "id"> = { item: "New line item", quantity: 1, pricePerUnit: 0, source: "none", status: "not_started", category: "general" }
export const formatBudgetAmount = (value: number) => `$${value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
export const lineTotal = (line: BudgetLineItem) => line.quantity * line.pricePerUnit
export const budgetTotal = (lines: readonly BudgetLineItem[] | undefined) => (lines ?? []).reduce((total, line) => total + lineTotal(line), 0)
export const FUNDING_STAGES = [
  { id: "budget_request", label: "Budget request", lineStatus: "budget_request" },
  { id: "budget_approved", label: "Budget approved", lineStatus: "budget_approval" },
  { id: "purchase_request", label: "Purchase request", lineStatus: "purchase_request" },
  { id: "purchase_approved", label: "Purchase approved", lineStatus: "purchase_approval" },
  { id: "ordered_or_reimbursed", label: "Ordered or reimbursed", lineStatus: "order_placed" },
  { id: "attendance_submitted", label: "Attendance submitted", lineStatus: "attendance_submit" },
] as const satisfies readonly { id: FundingStage; label: string; lineStatus: BudgetItemStatus }[]

type BudgetState = Pick<DemoState, "funding">
const budgetSource = (source: Event["funding"]): BudgetSource => source === "dues" ? "organization" : source
const reached = (status: BudgetItemStatus, target: BudgetItemStatus) => (ORDER.get(status) ?? -1) >= (ORDER.get(target) ?? Infinity)
const legacyFor = (state: BudgetState, event: Event) => state.funding.find(entry => entry.eventId === event.id)

function allocationOf(event: Event, legacy?: Funding): FundingAllocation | undefined {
  if (event.fundingAllocation) return event.fundingAllocation
  if (!legacy) return undefined
  const { eventId: _eventId, stage: _stage, spent, ...allocation } = legacy
  void _eventId
  void _stage
  // An archived null means unreported spending; native allocations omit it until an amount is recorded.
  return spent == null ? allocation : { ...allocation, spent }
}

/** A missing line list can come from an old save. An explicitly empty list records a real deletion. */
function linesOf(event: Event, legacy?: Funding): BudgetLineItem[] {
  if (event.budgetItems) return event.budgetItems
  if (!legacy) return []
  // The original migration treated this historical stage as paid or reimbursed. New progression records Order Placed first.
  const lineStatus = legacy.stage === "ordered_or_reimbursed" ? "paid_reimbursed"
    : FUNDING_STAGES.find(stage => stage.id === legacy.stage)?.lineStatus ?? "not_started"
  return [{
    id: event.id + ":budget:1", item: "Migrated funding request", quantity: 1, pricePerUnit: legacy.amount,
    source: budgetSource(legacy.source), status: lineStatus, category: "general",
  }]
}

export function budgetLinesFor(state: BudgetState, event: Event): BudgetLineItem[] {
  return linesOf(event, event.budgetItems === undefined ? legacyFor(state, event) : undefined)
}

export function budgetFor(state: BudgetState, event: Event) {
  const legacy = !event.fundingAllocation || event.budgetItems === undefined ? legacyFor(state, event) : undefined
  const allocation = allocationOf(event, legacy)
  const source = budgetSource(allocation?.source ?? event.funding)
  const lines = linesOf(event, legacy)
  const applicationLines = source === "none" ? [] : lines.filter(line => line.source === source)
  const at = FUNDING_STAGES.reduce((current, stage, index) =>
    applicationLines.length > 0 && applicationLines.every(line => reached(line.status, stage.lineStatus)) ? index : current, -1)
  const stage = FUNDING_STAGES[at]?.id ?? null
  const nextStage = stage === null ? undefined : FUNDING_STAGES[at + 1]
  const predecessor = nextStage && BUDGET_STATUSES[(ORDER.get(nextStage.lineStatus) ?? 0) - 1]
  let advanceProblem: string | null = null
  if (!applicationLines.length) advanceProblem = "Add a budget line for this funding source before advancing."
  else if (!stage) advanceProblem = "Record Budget Request for each matching line after submitting it."
  else if (!nextStage) advanceProblem = "All application stages are recorded."
  else if (predecessor && applicationLines.some(line => !reached(line.status, predecessor.id))) {
    advanceProblem = "Record " + predecessor.label + " for every matching line before advancing."
  }
  return { lines, requested: budgetTotal(lines), source, applicationLines, requestedForApplication: budgetTotal(applicationLines), allocation,
    stage, nextStage, advanceProblem }
}

type EventBudgetView = ReturnType<typeof budgetFor>

export interface FundingAdvanceBasis {
  stage: FundingStage
  /** Stable, order-independent comparison of the exact source line fields that were reviewed. */
  lines: string
}

export function fundingAdvanceBasis(budget: EventBudgetView): FundingAdvanceBasis | undefined {
  if (!budget.stage) return undefined
  const lines = budget.applicationLines.map(({ id, item, status, category, quantity, pricePerUnit }) =>
    stableJson([id, item, status, category, quantity, pricePerUnit])).sort()
  return { stage: budget.stage, lines: stableJson([budget.source, lines]) }
}

export function fundingAdvanceProblem(budget: EventBudgetView, expected?: FundingAdvanceBasis): string | null {
  if (!budget.allocation) return "Start the funding application for this event in Event Budget."
  if (budget.advanceProblem) return budget.advanceProblem
  const basis = fundingAdvanceBasis(budget)
  if (!basis || expected?.stage !== basis.stage || expected.lines !== basis.lines)
    return "The funding lines changed. Review the current budget before applying."
  return null
}

export function advanceFundingLines(budget: EventBudgetView, expected?: FundingAdvanceBasis): BudgetLineItem[] | null {
  if (!budget.nextStage || fundingAdvanceProblem(budget, expected)) return null
  const status = budget.nextStage.lineStatus
  return budget.lines.map(line => line.source === budget.source && !reached(line.status, status) ? { ...line, status } : line)
}

/** The legacy USG tasks have separate food and speaker requests. Approval of another line does not release these steps. */
export function needsUsgApproval(state: BudgetState, event: Event, stepKey: string): boolean {
  const lines = budgetLinesFor(state, event)
  const relevant = lines.filter(line => line.source === "usg" &&
    (stepKey === "usg" ? line.category === "food" : line.category === "speaker" || line.category === "travel"))
  if (relevant.length) return relevant.some(line => !reached(line.status, "budget_approval"))
  // An undivided record from an older save represented the entire request.
  const migrated = lines.find(line => line.source === "usg" && line.item === "Migrated funding request")
  return !migrated || !reached(migrated.status, "budget_approval")
}

export const isBudgetControlledNode = (node: Node) => !!node.eventId && !!node.stepKey && node.stepKey in FINANCE_BUDGET_STEPS

function applies(line: BudgetLineItem, key: string) { return key !== "foodCompliance" || line.category === "food" }
export function budgetStepComplete(lines: BudgetLineItem[] | undefined, key: string) {
  const target = FINANCE_BUDGET_STEPS[key]
  if (!target) return false
  if (!lines?.length) return false
  if (target === "has_items") return true
  const relevant = lines.filter(line => applies(line, key))
  // A Food Exception is not applicable when the event budget has no food item.
  if (!relevant.length) return key === "foodCompliance"
  return relevant.every(line => reached(line.status, target))
}

/** Budget is the only completion authority for finance workflow steps. */
export function syncBudgetFlow(state: DemoState, eventId: string): DemoState {
  const event = state.events.find(e => e.id === eventId)
  if (!event) return state
  const lines = budgetLinesFor(state, event)
  let changed = false
  const nodes = state.nodes.map(node => {
    if (node.eventId !== eventId || !node.stepKey || !(node.stepKey in FINANCE_BUDGET_STEPS)) return node
    const complete = budgetStepComplete(lines, node.stepKey)
    const status: Node["status"] = complete ? "done" : node.status === "done" ? "unclaimed" : node.status
    if (status === node.status) return node
    changed = true
    return { ...node, status, completedOn: complete ? state.today : undefined, acceptedOn: complete ? node.acceptedOn : null, lastUpdate: state.today }
  })
  return changed ? { ...state, nodes } : state
}
