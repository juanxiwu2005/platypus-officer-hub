import type { DemoState } from "../data/types"

export const AUTOMATIC_REMINDER_DELAY_MS = 30_000

export function stampAutomaticActivation(before: DemoState | null, next: DemoState, now: number): DemoState {
  const previous = before?.org.settings
  const settings = next.org.settings
  const wasOn = previous?.reminderMode === "auto_email"
  const isOn = settings.reminderMode === "auto_email"
  if (wasOn === isOn) return next
  return { ...next, org: { ...next.org, settings: { ...settings, automaticReminderActivation: {
    generation: (previous?.automaticReminderActivation?.generation ?? 0) + 1,
    notBefore: isOn ? now + AUTOMATIC_REMINDER_DELAY_MS : null,
  } } } }
}

export function automaticReminderEligible(state: DemoState, now: number, generation?: number): boolean {
  const { reminderMode, automaticReminderActivation: activation } = state.org.settings
  if (reminderMode !== "auto_email") return false
  if (!activation) return generation === undefined
  return generation === activation.generation && activation.notBefore !== null && now >= activation.notBefore
}
