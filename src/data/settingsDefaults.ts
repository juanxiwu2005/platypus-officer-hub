import type { OrgSettings, ReminderMode } from "./types"

/**
 * One home for every club-rule default and allowed range (Settings overhaul ⑥B, Juanxi 2026-12-02;
 * docs/feedback-fix/SETTINGS_OVERHAUL_PLAN.md, "Saving"). Setup, Settings, validation and the engine all read these,
 * so a number can no longer mean one thing on one screen and another in the rule engine. Types only: this file must
 * stay import-free so the engine and the startup bundle can use it without pulling anything else in.
 */

const range = (min: number, max: number) => ({ min, max }) as const
const inRange = (n: unknown, r: { min: number; max: number }): n is number => Number.isInteger(n) && (n as number) >= r.min && (n as number) <= r.max

/** Days early: the club deadline is the official deadline minus this many working days. Setup and Settings accept the same range. */
export const CLUB_BUFFER_RANGE = range(0, 10)
export const DEFAULT_CLUB_BUFFER_DAYS = 3
/** The quick-pick buttons the setup walkthrough shows. Any value in CLUB_BUFFER_RANGE is valid; a saved 4 stays 4. */
export const CLUB_BUFFER_PRESETS = [1, 2, 3, 5, 7] as const
export const validClubBuffer = (n: unknown): n is number => inRange(n, CLUB_BUFFER_RANGE)

/** Task length (M2b, Juanxi 2026-10-27): a new task is due this many days from today unless someone picks a date. */
export const TASK_DUE_CHOICES = [3, 5, 7] as const
export const DEFAULT_TASK_DUE_DAYS = 5
export const validTaskDueDays = (n: unknown): n is number => (TASK_DUE_CHOICES as readonly unknown[]).includes(n)
/** The task length the club uses: its saved choice, or the default when none is saved (or the saved value is not a choice). */
export const clubTaskDueDays = (settings: Pick<OrgSettings, "taskDueDays">): number => validTaskDueDays(settings.taskDueDays) ? settings.taskDueDays : DEFAULT_TASK_DUE_DAYS

/** Reminders per task (quick answer 1). The engine never sends more than the range's maximum, whatever is saved. */
export const REMINDER_CAP_RANGE = range(1, 3)
export const DEFAULT_REMINDERS_PER_TASK = 3
export const reminderCap = (settings: Pick<OrgSettings, "maxRemindersPerTask">): number =>
  Math.min(REMINDER_CAP_RANGE.max, Number.isFinite(settings.maxRemindersPerTask) ? settings.maxRemindersPerTask : DEFAULT_REMINDERS_PER_TASK)
/** At most this many reminder emails reach one person in any seven days (two of them kept for important reminders). Not a club setting. */
export const PERSON_WEEKLY_EMAIL_LIMIT = 6
/** After an owner says "acknowledged", Platypus expects their input this many days later unless they pick a date. Not a club setting. */
export const FOLLOWUP_DAYS = 2

/**
 * Follow-up days (SEO Ghost Owner Protocol): private check, temporary owner, recovery, counted from the last update, each 1 to 30 and
 * increasing. `nudgeDays` is the older reminder plan's two reminder days: hidden, and used only by a club without `reminderRuntime`.
 */
export const FOLLOWUP_DAY_RANGE = range(1, 30)
export const DEFAULT_SILENCE_PROTOCOL: OrgSettings["silenceProtocol"] = { nudgeDays: [3, 5], presidentDay: 7, reassignDay: 8, retroDay: 10 }

/** Who may create, change, cancel, archive and delete events. "leads" is the president and VP. */
export const EVENT_CREATOR_CHOICES = ["leads", "chosen", "everyone"] as const satisfies readonly NonNullable<OrgSettings["eventCreators"]>[]
export const DEFAULT_EVENT_CREATORS = "leads" satisfies NonNullable<OrgSettings["eventCreators"]>
/** At most this many chosen event creators (people or roles). */
export const MAX_EVENT_CREATORS = 20

/**
 * What a club with no saved reminder mode gets: no choice was ever made (a save from before P3-H), so nothing is sent by
 * Platypus and the president or VP sends each reminder themselves, exactly as "I review, then I send". The value stays
 * absent in the data (the study export reads its absence); this constant only says what the absence means.
 */
export const MISSING_REMINDER_MODE_MEANS: ReminderMode = "review_then_self"
export const effectiveReminderMode = (settings: Pick<OrgSettings, "reminderMode">): ReminderMode => settings.reminderMode ?? MISSING_REMINDER_MODE_MEANS

/** The club rules a new club (the sample club) starts with. Withdrawn fields keep their only allowed values. */
export const DEFAULT_ORG_SETTINGS: Omit<OrgSettings, "reminderMode" | "eventCreatorIds"> = {
  clubBufferBusinessDays: DEFAULT_CLUB_BUFFER_DAYS,
  silenceProtocol: DEFAULT_SILENCE_PROTOCOL,
  maxRemindersPerTask: DEFAULT_REMINDERS_PER_TASK,
  sendMode: "review",
  quietHours: { from: "22:00", to: "08:00" },
  taskDueDays: DEFAULT_TASK_DUE_DAYS,
  eventCreators: DEFAULT_EVENT_CREATORS,
}

/**
 * Saved data from an older build can lack a club rule. Fill each missing one with its default, once, when the data loads
 * (no schema change). A value that is present is kept as it is, even out of range: Settings shows it and asks for a valid one.
 * The reminder mode is never filled (see MISSING_REMINDER_MODE_MEANS). Returns the same object when nothing is missing.
 */
export function withSettingsDefaults(settings: OrgSettings): OrgSettings {
  const s = (settings && typeof settings === "object" ? settings : {}) as Partial<OrgSettings>
  const p = (s.silenceProtocol && typeof s.silenceProtocol === "object" ? s.silenceProtocol : {}) as Partial<OrgSettings["silenceProtocol"]>
  const num = (v: unknown) => typeof v === "number"
  const protocol = {
    nudgeDays: Array.isArray(p.nudgeDays) ? p.nudgeDays : [...DEFAULT_SILENCE_PROTOCOL.nudgeDays],
    presidentDay: num(p.presidentDay) ? p.presidentDay! : DEFAULT_SILENCE_PROTOCOL.presidentDay,
    reassignDay: num(p.reassignDay) ? p.reassignDay! : DEFAULT_SILENCE_PROTOCOL.reassignDay,
    retroDay: num(p.retroDay) ? p.retroDay! : DEFAULT_SILENCE_PROTOCOL.retroDay,
  }
  const protocolMissing = protocol.nudgeDays !== p.nudgeDays || protocol.presidentDay !== p.presidentDay || protocol.reassignDay !== p.reassignDay || protocol.retroDay !== p.retroDay
  const missing = !num(s.clubBufferBusinessDays) || !num(s.maxRemindersPerTask) || protocolMissing || s.sendMode === undefined || !s.quietHours || s.taskDueDays === undefined || s.eventCreators === undefined
  if (!missing && s === settings) return settings
  return {
    ...s,
    clubBufferBusinessDays: num(s.clubBufferBusinessDays) ? s.clubBufferBusinessDays! : DEFAULT_CLUB_BUFFER_DAYS,
    silenceProtocol: protocolMissing ? protocol : s.silenceProtocol!,
    maxRemindersPerTask: num(s.maxRemindersPerTask) ? s.maxRemindersPerTask! : DEFAULT_REMINDERS_PER_TASK,
    sendMode: s.sendMode ?? "review",
    quietHours: s.quietHours ?? { ...DEFAULT_ORG_SETTINGS.quietHours },
    taskDueDays: s.taskDueDays ?? DEFAULT_TASK_DUE_DAYS,
    eventCreators: s.eventCreators ?? DEFAULT_EVENT_CREATORS,
  }
}
