import type { Action } from "../data/store"
import type { DemoState } from "../data/types"

export const AUTOMATIC_REMINDER_DELAY_MS = 30_000

export function stampAutomaticActivation(before: DemoState | null, next: DemoState, now: number, restart = false): DemoState {
  const previous = before?.org.settings
  const settings = next.org.settings
  const wasOn = previous?.reminderMode === "auto_email"
  const isOn = settings.reminderMode === "auto_email"
  if (wasOn === isOn && (!restart || !isOn && !previous?.automaticReminderActivation)) return next
  return { ...next, org: { ...next.org, settings: { ...settings, automaticReminderActivation: {
    generation: (previous?.automaticReminderActivation?.generation ?? 0) + 1,
    notBefore: isOn ? now + AUTOMATIC_REMINDER_DELAY_MS : null,
  } } } }
}

export function automaticReminderEligible(state: DemoState, now: number | null, generation?: number): boolean {
  const { reminderMode, automaticReminderActivation: activation } = state.org.settings
  if (now === null || reminderMode !== "auto_email") return false
  if (!activation) return generation === undefined
  return generation === activation.generation && activation.notBefore !== null && now >= activation.notBefore
}

/** Automatic records require the current activation and its clock; manual records have their own authorization. */
export function reminderActionEligible(state: DemoState, action: Action, now: number | null): boolean {
  if ((action.type === "recordReminderBatch" || action.type === "recordReminderDigests") && action.via === "automatic") {
    return automaticReminderEligible(state, now, action.context?.activationGeneration)
  }
  return true
}
