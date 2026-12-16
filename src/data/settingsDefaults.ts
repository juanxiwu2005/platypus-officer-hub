import type { OrgSettings, ReminderMode, ReminderStage, ReminderTimeline } from "./types"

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

/**
 * Task length (M2b, Juanxi 2026-10-27): a new task is due this many days from today unless someone picks a date. Since the reminder
 * timeline (DECISIONS §7b) the same number is the start reminder's offset: the start reminder goes out this many days before a task's
 * club deadline. The choices are the setup walkthrough's quick picks; any whole number in TASK_DUE_RANGE is valid.
 */
export const TASK_DUE_CHOICES = [3, 5, 7] as const
export const TASK_DUE_RANGE = range(2, 21)
export const DEFAULT_TASK_DUE_DAYS = 5
export const validTaskDueDays = (n: unknown): n is number => inRange(n, TASK_DUE_RANGE)
/** The task length the club uses: its saved choice, or the default when none is saved (or the saved value is not a choice). */
export const clubTaskDueDays = (settings: Pick<OrgSettings, "taskDueDays">): number => validTaskDueDays(settings.taskDueDays) ? settings.taskDueDays : DEFAULT_TASK_DUE_DAYS

/** Reminders per task (quick answer 1). The engine never sends more than the range's maximum, whatever is saved. */
export const REMINDER_CAP_RANGE = range(1, 3)
export const DEFAULT_REMINDERS_PER_TASK = 3
export const reminderCap = (settings: Pick<OrgSettings, "maxRemindersPerTask">): number =>
  Math.min(REMINDER_CAP_RANGE.max, Number.isFinite(settings.maxRemindersPerTask) ? settings.maxRemindersPerTask : DEFAULT_REMINDERS_PER_TASK)
/**
 * The reminder timeline (Settings redesign, DECISIONS §7b, §1.3, §11.1, §11.13). Offsets are calendar days around a task's club
 * deadline. The nudge comes before it and must stay after the start reminder (nudgeDays < taskDueDays); the check-in and overdue
 * reminder come after it, check-in first (checkDays < overdueDays). The recovery plan, with "Suggest a cover", is fixed at
 * RECOVERY_AFTER_OVERDUE_DAYS after Overdue and follows the check-in switch. Recommended: nudge 3, check-in 2, overdue 3 (overdue
 * was hardcoded at 3 days after the deadline before it became a setting), every stage on.
 */
export const REMINDER_STAGES: readonly ReminderStage[] = ["start", "nudge", "club", "check", "over"]
export const NUDGE_DAY_RANGE = range(1, 20)
export const CHECK_DAY_RANGE = range(1, 13)
export const OVERDUE_DAY_RANGE = range(2, 14)
export const RECOVERY_AFTER_OVERDUE_DAYS = 2
export const DEFAULT_REMINDER_TIMELINE: ReminderTimeline = { nudgeDays: 3, checkDays: 2, overdueDays: 3, stages: { start: true, nudge: true, club: true, check: true, over: true } }
/**
 * The stage switches that the older "Reminders per task" number meant: 1 sent the start reminder only, 2 the start and due-day
 * reminders, 3 every reminder (the no-reply nudge and the overdue reminder too). The private check-in never counted toward it.
 */
export function stagesFromCap(cap: unknown): ReminderTimeline["stages"] {
  const n = typeof cap === "number" && Number.isFinite(cap) ? Math.max(REMINDER_CAP_RANGE.min, Math.min(REMINDER_CAP_RANGE.max, Math.floor(cap))) : DEFAULT_REMINDERS_PER_TASK
  return { start: true, nudge: n >= 3, club: n >= 2, check: true, over: n >= 3 }
}
/** The "Reminders per task" number kept in step with the switches (export and older readers): the owner reminders that are on, 1 to 3. */
export function capFromStages(stages: ReminderTimeline["stages"]): number {
  const on = (["start", "nudge", "club", "over"] as const).filter(k => stages[k]).length
  return Math.max(REMINDER_CAP_RANGE.min, Math.min(REMINDER_CAP_RANGE.max, on))
}
const isTimeline = (t: unknown): t is ReminderTimeline => {
  const x = t as Partial<ReminderTimeline> | null
  return !!x && typeof x === "object" && [x.nudgeDays, x.checkDays, x.overdueDays].every(n => typeof n === "number")
    && !!x.stages && typeof x.stages === "object" && REMINDER_STAGES.every(k => typeof x.stages![k] === "boolean")
}
/** The club's reminder timeline: the saved one, or for saved data from before it the recommended offsets with the switches the reminder limit meant. */
export const reminderTimelineOf = (settings: Pick<OrgSettings, "reminderTimeline" | "maxRemindersPerTask">): ReminderTimeline =>
  isTimeline(settings.reminderTimeline) ? settings.reminderTimeline
    : { ...DEFAULT_REMINDER_TIMELINE, stages: stagesFromCap(settings.maxRemindersPerTask) }
/** The problem with a timeline, or null. `startDays` is the task length (the start reminder's offset). */
export function reminderTimelineProblem(t: unknown, startDays: number): string | null {
  if (!isTimeline(t)) return "Choose the reminder stages."
  if (!inRange(t.nudgeDays, NUDGE_DAY_RANGE) || t.nudgeDays >= startDays) return "The nudge must come after the start reminder and before the club deadline."
  if (!inRange(t.checkDays, CHECK_DAY_RANGE) || !inRange(t.overdueDays, OVERDUE_DAY_RANGE) || t.checkDays >= t.overdueDays) return "The check-in must come after the club deadline and before the overdue reminder."
  return null
}

/** Default for clubs that have not saved a weekly email limit. */
export const PERSON_WEEKLY_EMAIL_LIMIT = 6
export const WEEKLY_REMINDER_EMAIL_CHOICES = [3, PERSON_WEEKLY_EMAIL_LIMIT, 10, "unlimited"] as const
type WeeklyReminderEmailLimit = NonNullable<OrgSettings["weeklyReminderEmailLimit"]>
export const validWeeklyReminderEmailLimit = (value: unknown): value is WeeklyReminderEmailLimit =>
  WEEKLY_REMINDER_EMAIL_CHOICES.some(option => option === value)
export const weeklyReminderEmailLimit = (settings: Pick<OrgSettings, "weeklyReminderEmailLimit">): WeeklyReminderEmailLimit =>
  validWeeklyReminderEmailLimit(settings.weeklyReminderEmailLimit) ? settings.weeklyReminderEmailLimit : PERSON_WEEKLY_EMAIL_LIMIT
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
 * What a club with no saved reminder mode gets: no choice was ever made (a save from before P3-H). It used to mean "I review, then I
 * send"; that answer was withdrawn (DECISIONS §7a, 2026-12-05), so the absence now means "I review, then Platypus sends". The value
 * stays absent in the data (the study export reads its absence); this constant only says what the absence means.
 */
export const MISSING_REMINDER_MODE_MEANS: ReminderMode = "review_then_auto"
/** The withdrawn "I review, then I send" answer reads as "I review, then Platypus sends" (DECISIONS §7a). */
export const currentReminderMode = (mode: unknown): ReminderMode | undefined => mode === "auto_email" ? "auto_email" : mode === "review_then_auto" || mode === "review_then_self" ? "review_then_auto" : undefined
/** How reminders go out in this club: the saved choice, with the withdrawn answer and no answer both meaning "I review, then Platypus sends". */
export const effectiveReminderMode = (settings: Pick<OrgSettings, "reminderMode">): ReminderMode => currentReminderMode(settings.reminderMode) ?? MISSING_REMINDER_MODE_MEANS

/** The club rules a new club (the sample club) starts with. Withdrawn fields keep their only allowed values. */
export const DEFAULT_ORG_SETTINGS: Omit<OrgSettings, "reminderMode" | "eventCreatorIds"> = {
  clubBufferBusinessDays: DEFAULT_CLUB_BUFFER_DAYS,
  silenceProtocol: DEFAULT_SILENCE_PROTOCOL,
  maxRemindersPerTask: DEFAULT_REMINDERS_PER_TASK,
  sendMode: "review",
  quietHours: { from: "22:00", to: "08:00" },
  taskDueDays: DEFAULT_TASK_DUE_DAYS,
  eventCreators: DEFAULT_EVENT_CREATORS,
  reminderTimeline: DEFAULT_REMINDER_TIMELINE,
}

/**
 * Saved data from an older build can lack a club rule. Fill each missing one with its default, once, when the data loads
 * (no schema change). A value that is present is kept as it is, even out of range: Settings shows it and asks for a valid one.
 * The reminder mode is never filled (see MISSING_REMINDER_MODE_MEANS), but the withdrawn "I review, then I send" becomes "I review,
 * then Platypus sends" (DECISIONS §7a). The reminder timeline is filled from the reminder limit (reminderTimelineOf).
 * Returns the same object when nothing is missing.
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
  const legacyMode = s.reminderMode === "review_then_self"
  const timelineMissing = s.reminderTimeline === undefined
  const missing = !num(s.clubBufferBusinessDays) || !num(s.maxRemindersPerTask) || protocolMissing || s.sendMode === undefined || !s.quietHours || s.taskDueDays === undefined || s.eventCreators === undefined || legacyMode || timelineMissing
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
    ...(legacyMode ? { reminderMode: "review_then_auto" as const } : {}),
    ...(timelineMissing ? { reminderTimeline: structuredClone(reminderTimelineOf({ maxRemindersPerTask: s.maxRemindersPerTask ?? DEFAULT_REMINDERS_PER_TASK })) } : {}),
  }
}
