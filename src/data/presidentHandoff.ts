import { isPresidentAs } from "./capabilities"
import type { DemoState } from "./types"

export const PRESIDENT_HANDOFF_ITEMS = ["club", "handoff", "teams", "permissions", "workflow", "reminders"] as const
export type PresidentHandoffItem = typeof PRESIDENT_HANDOFF_ITEMS[number]
export interface PresidentHandoffReview {
  roundId: string
  completedOn: string
  checked: PresidentHandoffItem[]
}

/**
 * An ad hoc round represents a club handover only if it includes the Presidency. A full round uses its recorded scope.
 * Unstaffed seats with no successor have no handover to confirm. A seat that was staffed or has a successor still counts.
 */
function completedReview(s: DemoState): PresidentHandoffReview | null {
  const round = s.handoff
  if (!round?.roleIds.length) return null
  const confirmed: DemoState["handoffRoles"] = []
  for (const roleId of round.roleIds) {
    const record = s.handoffRoles.find(entry => entry.roleId === roleId)
    const role = s.roles.find(entry => entry.id === roleId)
    if (record?.completed) confirmed.push(record)
    else if (role?.holderId || record?.incomingId || record?.outgoingId) return null
  }
  if (!confirmed.length) return null
  if (round.partial && !s.roles.some(role => role.fn === "president" && confirmed.some(record => record.roleId === role.id))) return null
  const completedOn = confirmed.reduce((latest, record) => record.completedOn && record.completedOn > latest ? record.completedOn : latest, "") || s.today
  return { roundId: round.id, completedOn, checked: [] }
}

export function recordCompletedPresidentHandoff(s: DemoState): DemoState {
  const existing = s.presidentHandoffReviews ?? []
  if (existing.some(entry => entry.roundId === s.handoff?.id)) return s
  const review = completedReview(s)
  return review ? { ...s, presidentHandoffReviews: [...existing, review] } : s
}

export function presidentHandoffReviews(s: DemoState): PresidentHandoffReview[] {
  if (!isPresidentAs(s)) return []
  return recordCompletedPresidentHandoff(s).presidentHandoffReviews ?? []
}

export function tickPresidentHandoff(s: DemoState, roundId: string, item: PresidentHandoffItem, done: boolean): DemoState {
  if (!PRESIDENT_HANDOFF_ITEMS.includes(item) || typeof done !== "boolean") return s
  const reviews = presidentHandoffReviews(s)
  const review = reviews.find(entry => entry.roundId === roundId)
  if (!review || review.checked.includes(item) === done) return s
  const checked = done ? [...review.checked, item] : review.checked.filter(id => id !== item)
  return { ...s, presidentHandoffReviews: reviews.map(entry => entry === review ? { ...entry, checked } : entry) }
}

export function withoutPresidentHandoffReviews(s: DemoState): DemoState {
  if (s.presidentHandoffReviews === undefined) return s
  const { presidentHandoffReviews: _private, ...rest } = s
  return rest
}
