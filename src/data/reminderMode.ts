import type { LegacyReminderMode, ReminderMode } from "./types"

/**
 * How reminders go out, in the order Settings shows them (DECISIONS §7a, 2026-12-05): "Send automatically" and "I review, then
 * Platypus sends". The third answer the walkthrough's Reminders screen once offered, "I review, then I send" (`review_then_self`), was
 * withdrawn: saved data holding it reads as "review_then_auto" (settingsDefaults.ts, withSettingsDefaults and currentReminderMode).
 */
export const REMINDER_MODES = ["auto_email", "review_then_auto"] as const satisfies readonly ReminderMode[]
/** Every answer a study log may hold, the withdrawn one included, so older exports still read the answer that was given. */
export const STUDY_REMINDER_MODES = ["auto_email", "review_then_self", "review_then_auto"] as const satisfies readonly (ReminderMode | LegacyReminderMode)[]
/**
 * S2 (Juanxi, 2026-11-22): the sending mode a new club starts with, "I review, Platypus sends". Used by the sample club (seedDemo) and by
 * every club created through setup when no mode is given. Existing saves keep whatever they have, including no choice.
 */
export const DEFAULT_REMINDER_MODE: ReminderMode = "review_then_auto"
export const isReminderMode = (v: unknown): v is ReminderMode => typeof v === "string" && (REMINDER_MODES as readonly string[]).includes(v)
/** A current answer or the withdrawn one: what the study export and older setup requests may carry. */
export const isStudyReminderMode = (v: unknown): v is ReminderMode | LegacyReminderMode => typeof v === "string" && (STUDY_REMINDER_MODES as readonly string[]).includes(v)
/**
 * Settings offers these reminder choices (DECISIONS §7a). The stored values and the test ids preserve the choice across wording
 * changes. Since 2026-12-12 the server emails each person once a day at the time they chose (docs/reminders/DAILY_EMAIL.md).
 */
export const REMINDER_MODE_COPY = {
  title: "How reminders go out",
  options: {
    auto_email: { title: "Send automatically", body: "Platypus emails each person once a day, at the time they chose." },
    review_then_auto: { title: "I review, then Platypus sends", body: "Drafts wait for your approval, then Platypus emails each person at the time they chose." },
  },
} as const satisfies { title: string; options: Record<ReminderMode, { title: string; body: string }> }
/** The radio button's data-testid, which the interaction log keeps (`payload.testid`): the export reads the choice back from it. */
export const reminderModeTestId = (mode: ReminderMode | LegacyReminderMode) => `reminder-mode-${mode}`
