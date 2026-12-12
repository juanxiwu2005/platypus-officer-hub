import type { DemoState } from "../data/types"
import type { ReminderBatch } from "./deliveryContracts"
import { reminderBatchContext } from "./deliveryContracts"
import { can } from "../data/capabilities"
import { effectiveReminderMode } from "../data/settingsDefaults"
import { isReminderRuntime } from "./runtime"
import { taskAccessIssueValid, taskAccessToken, usableTaskAccessGrant } from "./taskAccess"
import { confirmPlannedReminder } from "./adapter"
import { buildReminderInput } from "./facts"
import { planReminders } from "./engine"
import { sameJson } from "../lib/sameJson"

/** Each entry is checked against the state left by the previous entry, including recipient limits. */
export function recordReminderBatch(s: DemoState, batch: ReminderBatch): DemoState {
  if (!isReminderRuntime(s.reminderRuntime) || s.reminderRuntime.version !== 2 || !batch || !Array.isArray(batch.entries)) return s
  if (!sameJson(batch.context, reminderBatchContext(s))) return s
  // Sending is the reminders right (Settings › Permissions, wave 1 follow-up), checked here so the server follows.
  const mode = effectiveReminderMode(s.org.settings)
  if (batch.via === "automatic" ? mode !== "auto_email" : batch.via !== "platypus" || mode !== "review_then_auto" || !can(s, "reminders.edit")) return s
  if (s.taskAccessGrants !== undefined && !Array.isArray(s.taskAccessGrants)) return s
  const order = new Map(planReminders(buildReminderInput(s, s.reminderRuntime)).ready.map((c, index) => [c.id, index]))
  let next = s
  for (const entry of batch.entries.slice(0, 200).sort((a, b) => (order.get(a?.candidateId) ?? Infinity) - (order.get(b?.candidateId) ?? Infinity))) {
    try {
      const grant = entry.grant
      const old = usableTaskAccessGrant(next, taskAccessToken(grant))
      if (!old && (!taskAccessIssueValid(next, grant, batch.via === "automatic") || next.taskAccessGrants?.some(g => g?.id === grant.id))) continue
      const prepared = old ? next : { ...next, taskAccessGrants: [...(next.taskAccessGrants ?? []), grant] }
      const recorded = confirmPlannedReminder(prepared, entry.candidateId, batch.via, entry.message)
      if (recorded.reminderRuntime !== prepared.reminderRuntime) next = recorded
    } catch { /* A stale or malformed entry cannot abort or falsely record the rest of the batch. */ }
  }
  return next
}
