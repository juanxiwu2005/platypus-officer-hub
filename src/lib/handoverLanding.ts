import type { DemoState } from "../data/types"

/**
 * Where a person lands when the member welcome ends (Juanxi 2026-12-12): a next officer named on an open handover goes straight to
 * that role's five-step handover page, everyone else to their tasks.
 */
export function afterJoinPath(state: DemoState, personId: string): string {
  const person = state.people.find(p => p.id === personId)
  const record = person?.incomingFor ? state.handoffRoles.find(h => h.roleId === person.incomingFor && !h.completed && h.incomingId === personId) : undefined
  return record ? `/handoff/${encodeURIComponent(record.roleId)}` : "/tasks"
}
