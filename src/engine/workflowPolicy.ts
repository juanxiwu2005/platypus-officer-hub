import type { Anchor, StepCond } from "../data/types"
import { ruleSourceNames } from "../data/rules"

/** Organization lifecycle steps already required by the event generator. */
export const CORE_EVENT_STEP_KEYS = [
  "plan", "backup", "venuechoice", "registry", "venue", "moderator", "materials", "checkin", "headcount", "thankyou", "feedback", "postmarketing", "photoBackup", "invoice", "attendance", "spending", "financeRecord", "documentation",
  "budget", "quotes", "budgetRequest", "budgetApproval", "purchaseRequest", "purchaseApproval", "orderPlaced",
  "marketingNeeds", "contentCreation", "promotionItems", "content", "reminder", "finalcheck",
] as const

interface PolicyItem {
  key?: string
  id?: string
  stepKey?: string | null
  title?: string
  ruleIds?: readonly string[]
  anchor?: Pick<Anchor, "kind"> | null
  status?: string
}
const core = new Set<string>(CORE_EVENT_STEP_KEYS)
const structure = new Set(["finalcheck", "review", "checkin", "runshow", "headcount"])
const virtual = new Set(["__start__", "__event__", "__end__", "__premerge__", "__poststart__"])
const keyOf = (item: PolicyItem) => item.key ?? item.stepKey ?? ""

export const isCoreStep = (item: PolicyItem): boolean => core.has(keyOf(item)) || structure.has(keyOf(item))

/**
 * The purchasing chain of the standard event workflow (Settings redesign §11.5, Juanxi 2026-12-05). These core steps stay
 * required and cannot be removed, but a new event gets them only when it needs funding: the existing "funding" condition
 * (the New event form's "Need funding or reimbursement" question). Only events with `createdOn` follow this; older events keep
 * their tasks. Close-out finance steps (invoice, attendance, reimbursement, finance record) are not part of the chain.
 */
export const FUNDING_CHAIN_KEYS = ["budget", "quotes", "budgetRequest", "budgetApproval", "purchaseRequest", "purchaseApproval", "orderPlaced"] as const
const fundingChain = new Set<string>(FUNDING_CHAIN_KEYS)
/** The condition a core step of the standard workflow carries, if any. Clubs cannot change it. */
export const coreCondition = (item: PolicyItem): StepCond | undefined => fundingChain.has(keyOf(item)) ? "funding" : undefined
export const isAsuStep = (item: PolicyItem): boolean => !!item.ruleIds?.length || item.anchor?.kind === "rule"

/** One deletion rule for the menu, template validator and event reducer. */
export function deletionReason(item: PolicyItem): string | null {
  if (virtual.has(item.id ?? item.key ?? "")) return "This is a workflow station, not a removable task."
  if (isAsuStep(item)) return `An ASU rule requires this step${item.ruleIds?.length ? ` (${ruleSourceNames(item.ruleIds).join("; ")})` : ""}.`
  if (isCoreStep(item)) return structure.has(keyOf(item)) ? "This step connects the event workflow and must stay." : "This step is part of the required organization event workflow."
  if (item.status === "done") return "It is already done and counts toward the contribution board."
  return null
}
