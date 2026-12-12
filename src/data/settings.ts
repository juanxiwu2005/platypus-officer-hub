import type { Channel, DemoState, Event, StepTemplate, Goal, LegacyReminderMode, OrgSettings, PermissionMap, Person, ReminderMode, Role, RoleFunction, WorkflowBranch, WorkflowTeam, WorkspaceConfig } from "./types"
import { DEFAULT_REMINDER_MODE, isReminderMode } from "./reminderMode"
import { MAX_DUTIES, MAX_ROLES, hasReportingLoop, orderRoles } from "./structure"
import type { CommandOp } from "../lib/commands"
import { sanitizeOps, validDate } from "../lib/commands"
import { canLead, isOfficer } from "./permissions"
import { can, cleanPermissionMap, isPresidentAs, type Capability } from "./capabilities"
import { roleChangeError } from "./roleEdits"
import { seasonRecord, syncSeasonRoles } from "./handoff"
import { CLUB_BUFFER_PRESETS, DEFAULT_ORG_SETTINGS, EVENT_CREATOR_CHOICES, FOLLOWUP_DAY_RANGE, MAX_EVENT_CREATORS, REMINDER_CAP_RANGE, TASK_DUE_RANGE, capFromStages, clubTaskDueDays, currentReminderMode, reminderTimelineOf, reminderTimelineProblem, stagesFromCap, validClubBuffer, validTaskDueDays, validWeeklyReminderEmailLimit } from "./settingsDefaults"
import { applySchedule } from "../engine/schedule"
import { buildEventNodes } from "../engine/playbooks"
import { MAX_STEPS, PHASE_LIST, checkWorkflow, describeWorkflow, withOwners } from "../engine/workflow"
import { seedDemo } from "./seed"
import { withSampleScenario } from "./sampleScenario"
import { sameJson } from "../lib/sameJson"
import { teamsProblem, withDefaultTeams, withTeams } from "./workflowTeamSettings"
import { PRIVACY_POLICY_VERSION } from "../server/client/consent"
import { allowsSetupAction, hasAccountAvailability } from "./accountAvailability"
import { reminderRulesProblem, validPersonalDelay } from "../reminders/timing"
import { looksLikeCalendarLink } from "../lib/calendarLink"

export const ROLE_FUNCTIONS: { value: RoleFunction; label: string }[] = [
  { value: "president", label: "President" }, { value: "vice_president", label: "Vice president" },
  { value: "finance", label: "Finance" }, { value: "programs", label: "Programs" },
  { value: "marketing", label: "Marketing" }, { value: "outreach", label: "Outreach" },
  { value: "secretary", label: "Secretary" }, { value: "membership", label: "Membership" },
  { value: "advisor", label: "Advisor" },
]
export type ClubDraft = { name: string; mission: string; goals: Goal[]; roles: Role[]; people: Person[]; workspace: WorkspaceConfig }
/**
 * A person's own preferences. Their one-off free and busy times (`availabilityOverrides`) are not part of it: Calendar sync and Meeting
 * time save those with saveAvailability, so a preferences autosave holding an older copy can never wipe them (S3, 2026-12-02).
 */
export type ProfilePatch = Pick<Person, "name" | "email" | "phone" | "channels" | "remindAt" | "busyWeeks" | "careerGoal" | "interests" | "expectations" | "personalBufferDays" | "personalBufferEnabled" | "latestStartExtraWorkdays" | "freeSlots" | "weeklyAvailabilityHistory" | "asuId">
/** The setup walkthrough's quick picks for days early, under their old name. The allowed range is CLUB_BUFFER_RANGE (settingsDefaults.ts). */
export const BUFFER_CHOICES = CLUB_BUFFER_PRESETS
/** The preferred channel goes first; the person's other channels stay, in their order (the channel picker shows only the first). */
export const withPreferredChannel = (channels: readonly Channel[] | undefined, preferred: Channel): Channel[] => [preferred, ...(channels ?? []).filter(c => c !== preferred)]
export type FirstEvent = Extract<CommandOp, { op: "create_event" }>
const nonempty = (s: unknown, max: number) => typeof s === "string" && !!s.trim() && s.trim().length <= max
export const webLink = (s: string) => { try { return ["http:", "https:"].includes(new URL(s).protocol) } catch { return false } }
export const minutes = (s: string): number => /^([01]\d|2[0-3]):[0-5]\d$/.test(s) ? Number(s.slice(0, 2)) * 60 + Number(s.slice(3)) : NaN
const validFreeSlots = (slots: unknown): slots is Person["freeSlots"] => Array.isArray(slots) && slots.length <= 120 && slots.every(f => !!f && Number.isInteger(f.day) && f.day >= 0 && f.day <= 6 && Number.isFinite(minutes(f.from)) && Number.isFinite(minutes(f.to)) && minutes(f.to) > minutes(f.from))

/**
 * Withdrawn from saving: the calendar and folder links, the messaging choice and planning files are no longer edited or validated
 * when the club is saved, and their stored values are kept. Only planning notes are still edited (validPlanningNotes). Kept for imports and tests.
 */
export function validateWorkspace(w: WorkspaceConfig): string | null {
  if (!w || !webLink(w.calendarUrl) || (w.driveLink && !webLink(w.driveLink))) return "Use an http or https calendar/folder link."
  if (!["email", "whatsapp"].includes(w.messaging) || typeof w.planningNotes !== "string" || w.planningNotes.length > 2000) return "Choose a messaging channel and keep planning notes under 2,000 characters."
  if (!Array.isArray(w.files) || w.files.length > 3 || w.files.reduce((sum, f) => sum + f.size, 0) > 1_000_000) return "Keep up to three planning files, at most 1 MB in total."
  if (w.files.some(f => !nonempty(f.id, 100) || !nonempty(f.name, 160) || !/\.(txt|md|csv|pdf|docx|xlsx)$/i.test(f.name) || !Number.isInteger(f.size) || f.size < 1 || f.size > 512_000 || (f.text !== undefined && (typeof f.text !== "string" || f.text.length > 60_000)) || typeof f.dataUrl !== "string" || !/^data:[^,]*;base64,[A-Za-z0-9+/=]+$/.test(f.dataUrl) || f.dataUrl.length > 700_000)) return "Use small .txt, .md, .csv, .pdf, .docx or .xlsx files (up to 512 KB each)."
  return null
}
/** A workflow is saved only if its steps are well formed and nothing in it breaks an ASU rule (the engine's check, not the AI's). */
export function validateWorkflow(steps: StepTemplate[], roles: Role[], branches?: WorkflowBranch[]): string | null {
  if (!Array.isArray(steps) || steps.length < 1 || steps.length > MAX_STEPS) return `A workflow needs 1 to ${MAX_STEPS} steps.`
  if (new Set(steps.map(x => x.key)).size !== steps.length) return "Each step needs its own key."
  if (steps.some(x => !nonempty(x.key, 40) || !nonempty(x.title, 120) || typeof x.why !== "string" || x.why.length > 400 || !(PHASE_LIST as string[]).includes(x.phase) || !Number.isInteger(x.estDays) || x.estDays < 0 || x.estDays > 30 || !["light", "medium", "heavy"].includes(x.tier) || (x.dependsOn !== undefined && (!Array.isArray(x.dependsOn) || x.dependsOn.some(d => typeof d !== "string"))))) return "Give each step a title, a phase and 0 to 30 days of work."
  return checkWorkflow(steps, roles, undefined, branches).find(i => i.level === "blocked")?.text ?? null
}

export function validateGoals(goals: Goal[]): string | null {
  if (!Array.isArray(goals) || goals.length > 3 || new Set(goals.map(g => g.id)).size !== goals.length) return "Use up to three semester goals."
  return goals.some(g => !nonempty(g.label, 100) || !nonempty(g.id, 80) || !nonempty(g.unit, 20) || !Number.isFinite(g.target) || g.target <= 0 || g.target > 1_000_000 || !Number.isFinite(g.current) || g.current < 0) ? "Give each goal a name, a positive target, and a nonnegative current value." : null
}
export function validateRoles(roles: Role[], people: Person[]): string | null {
  if (!Array.isArray(roles) || roles.length < 1 || roles.length > MAX_ROLES || new Set(roles.map(r => r.id)).size !== roles.length || new Set(roles.map(r => r.displayName.trim().toLowerCase())).size !== roles.length) return `Use up to ${MAX_ROLES} roles, each with a different title.`
  if (roles.filter(r => r.fn === "president").length !== 1 || roles.filter(r => r.fn === "president" && r.holderId).length !== 1) return "Keep one president with an assigned officer."
  if (roles.some(r => !nonempty(r.id, 80) || !nonempty(r.displayName, 60) || !ROLE_FUNCTIONS.some(f => f.value === r.fn) || (r.holderId && !people.some(p => p.id === r.holderId)))) return "Each role needs a title and a valid officer."
  if (new Set(roles.filter(r => r.holderId).map(r => r.holderId)).size !== roles.filter(r => r.holderId).length) return "Each officer holds one role."
  if (people.some(p => isOfficer(p) && !roles.some(r => r.id === p.roleId && r.holderId === p.id))) return "Match every officer to their own role."
  if (roles.some(r => r.duties !== undefined && (typeof r.duties !== "string" || r.duties.length > MAX_DUTIES))) return `Keep each role's duties under ${MAX_DUTIES} characters.`
  if (roles.some(r => r.reportsToId && (r.reportsToId === r.id || !roles.some(x => x.id === r.reportsToId))) || hasReportingLoop(roles)) return "Each role reports to a different, existing role, with no loops."
  return null
}
export const validPlanningNotes = (notes: unknown): notes is string => typeof notes === "string" && notes.length <= 2000
/**
 * Contact checks. The research phase's rule (fictional example.org emails, 555-01xx phones, 9999 ASU IDs) ended on
 * 2026-12-01 (docs/PROGRESS.md decision log): real details are accepted. None of them enters AI context (src/lib/aiContext.ts).
 */
const validEmail = (email: unknown) => typeof email === "string" && email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
const validPhone = (phone: unknown) => typeof phone === "string" && (!phone.replace(/[ ().+-]/g, "") || /^\d{10,15}$/.test(phone.replace(/[ ().+-]/g, "")))
const validAsuId = (asuId: unknown) => asuId === undefined || asuId === "" || (typeof asuId === "string" && /^\d{10}$/.test(asuId))
/** Blank, or an email address: an officer named before they join has no email yet (their sign-in email fills it when they join). */
const optionalEmail = (email: unknown) => email === "" || validEmail(email)
/**
 * A person's own profile needs an email. `blankEmail`: the club setup and the officer directory, where an officer who has not joined
 * yet may have none (Juanxi, 2026-12-12: no made-up example.org addresses any more).
 */
export function validateProfile(p: ProfilePatch, { blankEmail = false }: { blankEmail?: boolean } = {}): string | null {
  if (!nonempty(p.name, 80) || !(blankEmail ? optionalEmail(typeof p.email === "string" ? p.email.trim() : p.email) : validEmail(p.email))) return "Enter a name and a valid email address."
  if (!validPhone(p.phone)) return "Leave the phone blank or enter a number with 10 to 15 digits."
  if (!validAsuId(p.asuId)) return "Leave the ASU ID blank or enter its 10 digits."
  if (!Array.isArray(p.channels) || !p.channels.length || new Set(p.channels).size !== p.channels.length || p.channels.some(c => !["whatsapp", "sms", "email"].includes(c)) || !["morning", "evening"].includes(p.remindAt)) return "Choose a preferred channel and morning/evening reminder time."
  if (!Array.isArray(p.busyWeeks) || p.busyWeeks.length > 20 || p.busyWeeks.some(d => !validDate(d) || new Date(d + "T12:00:00Z").getUTCDay() !== 1)) return "Choose valid busy weeks, beginning on Monday."
  if (![p.careerGoal, p.interests, p.expectations].every(v => typeof v === "string" && v.length <= 500)) return "Keep each profile note under 500 characters."
  if (!Number.isInteger(p.personalBufferDays) || p.personalBufferDays < 0 || p.personalBufferDays > 5 || typeof p.personalBufferEnabled !== "boolean") return "Extra days must be between zero and five working days."
  if (p.latestStartExtraWorkdays !== undefined && (!Number.isInteger(p.latestStartExtraWorkdays) || p.latestStartExtraWorkdays < 0 || p.latestStartExtraWorkdays > 5)) return "Extra days must be between zero and five working days."
  if (!validFreeSlots(p.freeSlots)) return "Each free slot needs a weekday and an end time later than its start."
  if (p.weeklyAvailabilityHistory !== undefined && (!Array.isArray(p.weeklyAvailabilityHistory) || p.weeklyAvailabilityHistory.length > 200 || p.weeklyAvailabilityHistory.some(v => !v || !validDate(v.startsOn) || !validFreeSlots(v.freeSlots)))) return "Weekly schedule history needs valid effective dates and times."
  return null
}
const PLANNING_NOTES_ERROR = "Keep planning notes under 2,000 characters."
export function validateClub(d: ClubDraft): string | null {
  if (!nonempty(d.name, 80) || !nonempty(d.mission, 300)) return "Enter a club name and mission (up to 300 characters)."
  if (!Array.isArray(d.people) || !d.people.some(isOfficer) || d.people.filter(isOfficer).length > MAX_ROLES || new Set(d.people.map(p => p.id)).size !== d.people.length || new Set(d.people.map(p => p.name.toLowerCase().trim())).size !== d.people.length) return "Give each officer a different name."
  for (const p of d.people) { const error = validateProfile(p, { blankEmail: true }); if (error) return error }
  // Of the workspace only planning notes are still edited; the withdrawn links and files are not checked (see validateWorkspace).
  return validateGoals(d.goals) ?? validateRoles(d.roles, d.people) ?? (validPlanningNotes(d.workspace?.planningNotes) ? null : PLANNING_NOTES_ERROR)
}
/** One-off free (true) or not free (false) half-hours, keyed "YYYY-MM-DD:<half-hour index>". */
export function validateAvailability(overrides: unknown): string | null {
  if (!overrides || typeof overrides !== "object" || Array.isArray(overrides) || Object.keys(overrides).length > 2_000 || Object.entries(overrides).some(([key, value]) => !/^\d{4}-\d{2}-\d{2}:\d{1,2}$/.test(key) || typeof value !== "boolean")) return "Weekly exceptions need valid dates and times."
  return null
}

/**
 * The club rules (Settings → Reminders and Permissions). Ranges come from settingsDefaults.ts. Withdrawn fields (`sendMode`,
 * `quietHours`, `matchingMode`) are not checked: no save writes them (mergeRules keeps the stored values). `nudgeDays` belongs to the
 * older reminder plan only: with `reminderRuntime` (every club since S2) it is neither checked nor allowed to hold back the private check day.
 * Without `s` the older plan is assumed, so callers that cannot say keep the stricter check.
 */
export function validateDefaults(d: OrgSettings, s?: Pick<DemoState, "reminderRuntime">): string | null {
  const p = d?.silenceProtocol
  const day = (n: unknown) => Number.isInteger(n) && (n as number) >= FOLLOWUP_DAY_RANGE.min && (n as number) <= FOLLOWUP_DAY_RANGE.max
  if (!validClubBuffer(d?.clubBufferBusinessDays)) return "Days early must be zero to ten working days."
  if (!p || ![p.presidentDay, p.reassignDay, p.retroDay].every(day) || !(p.presidentDay < p.reassignDay && p.reassignDay < p.retroDay)) return "Follow-up days must increase: private check, temporary owner, recovery (each 1 to 30)."
  if (!s?.reminderRuntime && (!Array.isArray(p.nudgeDays) || p.nudgeDays.length !== 2 || !p.nudgeDays.every(day) || !(p.nudgeDays[0] < p.nudgeDays[1] && p.nudgeDays[1] < p.presidentDay))) return `Follow-up days must increase: private check (after day ${Array.isArray(p.nudgeDays) ? p.nudgeDays[1] : "5"}), temporary owner, recovery.`
  if (!Number.isInteger(d.maxRemindersPerTask) || d.maxRemindersPerTask < REMINDER_CAP_RANGE.min || d.maxRemindersPerTask > REMINDER_CAP_RANGE.max) return "Keep the reminder limit between one and three."
  if (d.weeklyReminderEmailLimit !== undefined && !validWeeklyReminderEmailLimit(d.weeklyReminderEmailLimit)) return "Choose a weekly email limit of 3, 6, 10, or unlimited."
  if (d.taskDueDays !== undefined && !validTaskDueDays(d.taskDueDays)) return `Choose ${TASK_DUE_RANGE.min} to ${TASK_DUE_RANGE.max} days for a usual task.`
  if (d.reminderRules !== undefined) { const problem = reminderRulesProblem(d.reminderRules); if (problem) return problem }
  if (d.reminderTimeline !== undefined) { const problem = reminderTimelineProblem(d.reminderTimeline, d.reminderRules === undefined ? clubTaskDueDays(d) : TASK_DUE_RANGE.max); if (problem) return problem }
  if (d.reminderMode !== undefined && !isReminderMode(d.reminderMode)) return "Choose how reminders go out."
  if (d.eventCreators !== undefined && !(EVENT_CREATOR_CHOICES as readonly string[]).includes(d.eventCreators)) return "Choose who can create events."
  if (d.eventCreatorIds !== undefined && (!Array.isArray(d.eventCreatorIds) || d.eventCreatorIds.length > MAX_EVENT_CREATORS || d.eventCreatorIds.some(id => typeof id !== "string"))) return "Choose officers from the list."
  if (d.eventCreatorRoleIds !== undefined && (!Array.isArray(d.eventCreatorRoleIds) || d.eventCreatorRoleIds.length > MAX_EVENT_CREATORS || d.eventCreatorRoleIds.some(id => typeof id !== "string"))) return "Choose roles from the list."
  return null
}

/* ───────────── Saving, one part at a time (Settings overhaul ④B, Juanxi 2026-12-02) ───────────── */

/** Settings → Club. Only these fields; the workspace's other (withdrawn) fields are kept as stored. */
export type ClubProfile = { name: string; mission: string; goals: Goal[]; planningNotes: string }
/** Settings → People & teams → directory: one officer's contact fields. Only the fields given change. */
export type DirectoryEntry = { id: string } & Partial<Pick<Person, "name" | "email" | "phone" | "asuId">>
/**
 * Settings → Reminders: the club rules. Only the fields given change; `silenceProtocol` merges field by field. Who can create
 * events is no longer a club rule: it is a right in the permissions map, which only the president changes (savePermissions).
 */
export type ClubRules = Pick<OrgSettings, "weeklyReminderEmailLimit" | "clubBufferBusinessDays" | "maxRemindersPerTask" | "taskDueDays" | "reminderTimeline" | "reminderRules"> & {
  reminderMode?: OrgSettings["reminderMode"] | null
  silenceProtocol: Partial<OrgSettings["silenceProtocol"]>
}
export const CLUB_RULE_KEYS = ["weeklyReminderEmailLimit", "clubBufferBusinessDays", "maxRemindersPerTask", "taskDueDays", "reminderMode", "reminderTimeline", "reminderRules"] as const satisfies readonly (keyof ClubRules)[]
/** Fields a club-rules save must not carry: who can do what is set only in Permissions, by the president. */
const PERMISSION_KEYS = ["eventCreators", "eventCreatorIds", "eventCreatorRoleIds", "permissions"] as const

/** The part saves. Each changes only its own fields and checks only its own fields. */
export type SectionSaveAction =
  | { type: "saveClubProfile"; profile: Partial<ClubProfile>; expected?: Partial<ClubProfile> }
  /**
   * Settings › People & teams: the roles, and with them the teams (DECISIONS §4, REVIEW §3). `teams` and `roleTeams` are optional;
   * when one is given, the other defaults to what is stored. Without them, a role new to the club starts in its default team.
   */
  | { type: "saveRoles"; roles: Role[]; teams?: WorkflowTeam[]; roleTeams?: Record<string, string> }
  | { type: "saveDirectory"; entries: DirectoryEntry[] }
  | { type: "saveClubRules"; rules: Partial<ClubRules> }
  | { type: "saveReminderDelay"; personId: string; days: number }
  | { type: "saveAvailability"; personId: string; overrides: Record<string, boolean> }
  /** Settings › My preferences › Calendar sync: the viewer's own calendar link, or "" to remove it (DECISIONS §9c). */
  | { type: "saveCalendarLink"; personId: string; link: string; onlyIfUnset?: true }
  /** Settings › Permissions: the whole map, or null for the recommended seats. The president only (DECISIONS §1.1). */
  | { type: "savePermissions"; permissions: PermissionMap | null; explicitOverrides?: true }
export type ProfileSaveAction = { type: "saveProfile"; personId: string } & (
  { patch: ProfilePatch; invite?: string; fieldsOnly?: false }
  | { patch: Partial<ProfilePatch>; invite?: undefined; fieldsOnly: true; acceptedPolicyVersion?: string }
)
/** What trySave accepts: the five part saves and a person's own preferences. */
export type SaveAction = SectionSaveAction | ProfileSaveAction
export const SECTION_SAVE_TYPES = ["saveClubProfile", "saveRoles", "saveDirectory", "saveClubRules", "saveReminderDelay", "saveAvailability", "saveCalendarLink", "savePermissions"] as const satisfies readonly SectionSaveAction["type"][]

/** Why a save was refused. "denied": the viewer may not change this. "invalid": a field needs another value (the message says which). */
export type SaveRefusal = { reason: "denied" | "invalid"; message: string }
export const LEADS_ONLY_MESSAGE = "Only the president and vice president can change this."
/** Changing permissions belongs to the president's seat and cannot be given to anyone else (DECISIONS §1.1, §11.10). */
export const PRESIDENT_ONLY_PERMISSIONS_MESSAGE = "Only the president can change permissions."
const defined = <T extends object>(patch: T): Partial<T> => Object.fromEntries(Object.entries(patch ?? {}).filter(([, v]) => v !== undefined)) as Partial<T>

const mergedProfile = (s: DemoState, patch: Partial<ClubProfile>): ClubProfile => {
  const p = defined(patch)
  return { name: p.name ?? s.org.name, mission: p.mission ?? s.org.mission, goals: p.goals ?? s.org.goals, planningNotes: p.planningNotes ?? s.org.workspace.planningNotes }
}
export function clubProfileProblem(s: DemoState, patch: Partial<ClubProfile>, expected?: Partial<ClubProfile>): string | null {
  if (!patch || typeof patch !== "object") return "Nothing to save."
  if (expected !== undefined) {
    if (!expected || typeof expected !== "object" || Array.isArray(expected)) return "Nothing to save."
    const current = mergedProfile(s, {})
    const fields = Object.keys(expected) as (keyof ClubProfile)[]
    if (fields.some(key => Object.hasOwn(patch, key) && !sameJson(
      current[key],
      typeof expected[key] === "string" && (key === "name" || key === "mission") ? expected[key].trim() : expected[key],
    ))) return "This club profile changed meanwhile. Review your edits and save again."
  }
  const m = mergedProfile(s, patch)
  if (!nonempty(m.name, 80)) return "Enter a club name (up to 80 characters)."
  if (!nonempty(m.mission, 300)) return "Enter a club mission (up to 300 characters)."
  return validateGoals(m.goals) ?? (validPlanningNotes(m.planningNotes) ? null : PLANNING_NOTES_ERROR)
}

/**
 * The stored rules with the given ones on top. Withdrawn fields and anything not a rule keep their stored values. The reminder limit
 * and the timeline's stage switches stay in step (DECISIONS §7b): a saved timeline sets the limit to the owner reminders it has on, and
 * a limit saved alone (an older caller) sets the owner switches it meant, keeping the check-in switch. Null restores an unset
 * reminder mode when undoing a change from the older implicit setting.
 */
export function mergeRules(stored: OrgSettings, patch: Partial<ClubRules>): OrgSettings {
  const p = defined(patch ?? {})
  const picked: Partial<OrgSettings> = Object.fromEntries(CLUB_RULE_KEYS.filter(k => k in p).map(k => [k, p[k] !== null && typeof p[k] === "object" ? structuredClone(p[k]) : p[k]]))
  const protocol = p.silenceProtocol && typeof p.silenceProtocol === "object" ? { ...stored.silenceProtocol, ...defined(p.silenceProtocol) } : stored.silenceProtocol
  const timeline = picked.reminderTimeline
  if (timeline && typeof timeline === "object" && timeline.stages && typeof timeline.stages === "object") picked.maxRemindersPerTask = capFromStages(timeline.stages)
  else if (picked.maxRemindersPerTask !== undefined && picked.maxRemindersPerTask !== stored.maxRemindersPerTask && Number.isInteger(picked.maxRemindersPerTask)) {
    const current = reminderTimelineOf(stored)
    picked.reminderTimeline = { ...structuredClone(current), stages: { ...stagesFromCap(picked.maxRemindersPerTask), check: current.stages.check } }
  }
  const next = { ...stored, ...picked, silenceProtocol: protocol }
  if (p.reminderMode === null) delete next.reminderMode
  return next
}
export const clubRulesProblem = (s: DemoState, patch: Partial<ClubRules>): string | null =>
  !patch || typeof patch !== "object" ? "Nothing to save."
    : PERMISSION_KEYS.some(k => k in patch) ? "Who can create events is set in Permissions."
    : validateDefaults(mergeRules(s.org.settings, patch), s)

/** Settings → directory: the first problem, naming the person and the field, so one officer's bad email says whose it is. */
/** Owner decision (Juanxi, 2026-12-12): a member's email in the club is the email they sign in with, and nobody can change it in Platypus. */
const SIGN_IN_EMAIL_FIXED = "A member's email is the one they sign in with and cannot be changed here."

export function directoryProblem(s: DemoState, entries: DirectoryEntry[]): { personId: string | null; field: "name" | "email" | "phone" | "asuId" | null; message: string } | null {
  if (!Array.isArray(entries) || entries.length > 100 || entries.some(e => !e || typeof e.id !== "string") || new Set(entries.map(e => e.id)).size !== entries.length) return { personId: null, field: null, message: "Save each person once." }
  const merged = s.people.map(p => { const e = entries.find(x => x.id === p.id); return e ? { ...p, ...defined(e) } : p })
  for (const e of entries) {
    const before = s.people.find(p => p.id === e.id)
    if (!before) return { personId: e.id, field: null, message: "That person is no longer in the club." }
    const p = merged.find(x => x.id === e.id)!, who = before.name.trim() || "This officer"
    if (!nonempty(p.name, 80)) return { personId: p.id, field: "name", message: `${who}: enter a name (up to 80 characters).` }
    if (merged.some(x => x.id !== p.id && typeof x.name === "string" && x.name.trim().toLowerCase() === p.name.trim().toLowerCase())) return { personId: p.id, field: "name", message: `${p.name.trim()}: another person already has this name. Use a different name.` }
    if (!optionalEmail(typeof p.email === "string" ? p.email.trim() : p.email)) return { personId: p.id, field: "email", message: `${who}: enter a valid email address.` }
    if (before.accountEmail && typeof e.email === "string" && e.email.trim() !== before.email.trim()) return { personId: p.id, field: "email", message: `${who}: ${SIGN_IN_EMAIL_FIXED}` }
    if (!validPhone(p.phone ?? "")) return { personId: p.id, field: "phone", message: `${who}: leave the phone blank or enter a number with 10 to 15 digits.` }
    if (!validAsuId(p.asuId)) return { personId: p.id, field: "asuId", message: `${who}: leave the ASU ID blank or enter its 10 digits.` }
  }
  return null
}

const mentions = (value: unknown, id: string) => value !== undefined && JSON.stringify(value).includes(JSON.stringify(id))
/**
 * What still points at a saved, vacant role that a save would remove, or null when nothing does. Its own automatic team grouping and an
 * untouched handoff-season record are not counts: they belong to the role and go with it. Everything else (tasks and their approvers,
 * open work only this role's function can take, contacts, the event workflow, templates, events, the onboarding checklist, Playbook
 * questions, event creators, people, terms and handoff history, a closed role merged into it, roles reporting to it) does.
 */
export function roleInUse(s: DemoState, role: Role, remaining: Role[]): string | null {
  const id = role.id
  if (role.holderId || s.people.some(p => p.roleId === id || p.incomingFor === id)) return "an officer"
  const orphaned = s.nodes.some(n => n.status !== "done" && !n.ownerId && n.fn === role.fn) && !remaining.some(r => r.fn === role.fn)
  const season = s.handoffRoles.filter(h => h.roleId === id && !sameJson(h, seasonRecord(role)))
  const uses: [string, boolean][] = [
    ["tasks", orphaned || mentions(s.nodes, id)],
    ["contacts", mentions(s.contacts, id)],
    ["the event workflow or its templates", mentions(s.org.eventWorkflow, id) || mentions(s.org.workflowTemplates, id)],
    ["events", mentions(s.events, id)],
    ["the onboarding checklist", mentions(s.org.onboardingChecklist, id)],
    ["Playbook questions", mentions(s.playbook, id)],
    ["its handoff and history", season.length > 0 || mentions(s.roleTerms, id) || mentions(s.handoffHistory, id) || s.archivedRoles.some(a => a.closedInto === id)],
    ["roles that report to it", remaining.some(r => r.reportsToId === id)],
  ]
  return uses.filter(([, used]) => used).map(([what]) => what).join(", ") || null
}

/**
 * The roles a save may write. Who holds a role does not change here (Handoff does that), a new role starts open, a closed role stays
 * closed, and a saved role can be removed only while it is open, is not the president and nothing points at it (S2). Otherwise Close role
 * (which moves its work and keeps its history) is the way.
 */
export function rolesProblem(s: DemoState, roles: Role[]): string | null {
  if (!Array.isArray(roles) || roles.some(r => !r || typeof r.id !== "string")) return "Each role needs a title and a valid officer."
  if (roles.some(r => s.archivedRoles.some(a => a.id === r.id))) return "A closed role stays closed. Add a new role instead."
  for (const r of roles) {
    const old = s.roles.find(x => x.id === r.id)
    if (old ? (old.holderId ?? null) !== (r.holderId ?? null) : r.holderId) return "Who holds a role changes in Handoff, not here."
  }
  for (const old of s.roles.filter(o => !roles.some(r => r.id === o.id))) {
    if (old.fn === "president") return "The president role always stays."
    if (old.holderId) return `${old.displayName} has an officer. Hand it over in Handoff first, then use Close role.`
    const used = roleInUse(s, old, roles)
    if (used) return `${old.displayName} is still used by ${used}. Use Close role to move its work and keep its history.`
  }
  return roleChangeError(s, roles) ?? validateRoles(roles, s.people)
}

/** The checks behind every part save and saveProfile, in one place: the reducers refuse exactly when this returns a refusal. */
export function whyRefused(s: DemoState, a: SaveAction): SaveRefusal | null {
  const invalid = (message: string | null): SaveRefusal | null => message ? { reason: "invalid", message } : null
  // Incoming and former officers can change Settings only when the account setup rules allow the action.
  const viewer = s.people.find(p => p.id === s.viewerId)
  if (viewer && !isOfficer(viewer) && !allowsSetupAction(viewer, a)) return { reason: "denied", message: viewer.leftOn ? "Former officers can no longer change Settings." : "You can change these after your handover." }
  if (a.type === "saveReminderDelay") {
    if (!viewer || a.personId !== viewer.id) return { reason: "denied", message: "Change your own reminder delay." }
    return validPersonalDelay(a.days) ? null : invalid("Choose zero to fourteen calendar days.")
  }
  if (a.type === "saveProfile") {
    if (a.personId !== s.viewerId && (a.fieldsOnly || !a.invite || a.invite !== s.org.inviteCode)) return { reason: "denied", message: "You can change only your own preferences." }
    const person = s.people.find(p => p.id === a.personId)
    if (!person) return invalid("That person is no longer in the club.")
    if (!a.patch || typeof a.patch !== "object" || Array.isArray(a.patch)) return invalid("Nothing to save.")
    if (a.fieldsOnly && a.acceptedPolicyVersion !== undefined && (a.acceptedPolicyVersion !== PRIVACY_POLICY_VERSION
      || !person.accountSetup || !person.accountEmail || a.personId !== s.viewerId || !hasAccountAvailability(person))) {
      return invalid("Verify your email, save your availability and agree to the current Privacy Policy.")
    }
    const patch = a.fieldsOnly ? { ...profilePatch(person), ...defined(a.patch) } : a.patch
    // A member with an account signs in with Person.accountEmail, which is their email in the club; no save changes the stored one.
    if (person.accountEmail && typeof patch.email === "string" && patch.email.trim() !== person.email.trim()) return invalid(SIGN_IN_EMAIL_FIXED)
    // An officer named before they joined may still have no email: keeping it blank is not a new problem.
    const error = validateProfile(patch, { blankEmail: !person.email.trim() })
    if (error) return invalid(error)
    return invalid(s.people.some(p => p.id !== a.personId && p.name.toLowerCase() === patch.name.trim().toLowerCase()) ? "Another person already has this name. Choose a different one." : null)
  }
  if (a.type === "saveAvailability") {
    if (a.personId !== s.viewerId || !s.people.some(p => p.id === a.personId)) return { reason: "denied", message: "You can change only your own free times." }
    return invalid(validateAvailability(a.overrides))
  }
  if (a.type === "saveCalendarLink") {
    const person = s.people.find(p => p.id === a.personId)
    if (a.personId !== s.viewerId || !person) return { reason: "denied", message: "You can change only your own calendar link." }
    if (a.onlyIfUnset === true && person.calendarLink !== undefined) return invalid("A calendar preference was already saved.")
    return invalid(typeof a.link === "string" && (a.link === "" || looksLikeCalendarLink(a.link)) ? null : "Use a Google secret iCal address or an iCloud link.")
  }
  // The president's seat, read directly and never through `can`, so no change to the map can give this away (DECISIONS §1.1).
  if (a.type === "savePermissions") {
    if (!isPresidentAs(s)) return { reason: "denied", message: PRESIDENT_ONLY_PERMISSIONS_MESSAGE }
    return invalid(a.permissions === null || cleanPermissionMap(s, a.permissions, a.explicitOverrides === true) ? null : "Choose roles from the list.")
  }
  if (a.type === "saveClubRules" && a.rules?.weeklyReminderEmailLimit !== undefined && !isPresidentAs(s)) {
    return { reason: "denied", message: "Only the President can change the weekly reminder email limit." }
  }
  const capability: Capability = a.type === "saveRoles" || a.type === "saveDirectory" ? "roles.edit" : a.type === "saveClubRules" ? "reminders.edit" : "club.edit"
  if (!can(s, capability)) return { reason: "denied", message: LEADS_ONLY_MESSAGE }
  switch (a.type) {
    case "saveClubProfile": return invalid(clubProfileProblem(s, a.profile, a.expected))
    case "saveRoles": return invalid(rolesProblem(s, a.roles) ?? (a.teams !== undefined || a.roleTeams !== undefined ? teamsProblem(s, a.roles, a.teams ?? s.org.workflowTeams, a.roleTeams ?? s.org.workflowRoleTeams ?? {}) : null))
    case "saveDirectory": return invalid(directoryProblem(s, a.entries)?.message ?? null)
    case "saveClubRules": return invalid(clubRulesProblem(s, a.rules))
    default: return invalid("Nothing to save.")
  }
}

/** Saved roles with their history kept (Handoff stage 6), the function of their holders' tasks followed, and a removed open role's own leftovers gone. */
function withRoles(s: DemoState, draft: Role[]): DemoState {
  // Roles keep their old titles (Handoff stage 6): a rename adds the old one with today's date. The history is the club's record, so it is never taken from the form.
  const roles = orderRoles(draft.map(r => {
    const old = s.roles.find(x => x.id === r.id), name = r.displayName.trim()
    const { formerNames: _form, startNotes: _notes, renamedOn: _day, ...rest } = r
    const renamed = !!old && old.displayName !== name
    let formerNames = old?.formerNames ?? []
    // Autosave sees every pause while typing: only the first rename of a day records the title the role really had; going back to it removes the entry.
    // Today's entry, if any, already holds the title the role had this morning; without one, the title before this rename is it.
    if (renamed && !formerNames.some(f => f.until === s.today)) formerNames = [...formerNames, { name: old!.displayName, until: s.today }]
    if (renamed) formerNames = formerNames.filter(f => !(f.until === s.today && f.name === name))
    const renamedOn = renamed ? s.today : old?.renamedOn
    return { ...rest, displayName: name, ...(formerNames.length ? { formerNames } : {}), ...(renamedOn ? { renamedOn } : {}), ...(old?.startNotes ? { startNotes: old.startNotes } : {}) }
  }))
  const nodes = s.nodes.map(n => {
    const oldRole = s.roles.find(r => r.holderId === n.ownerId)
    const nextRole = roles.find(r => r.id === oldRole?.id)
    return nextRole && n.fn === oldRole?.fn ? { ...n, fn: nextRole.fn } : n
  })
  const removed = new Set(s.roles.filter(o => !roles.some(r => r.id === o.id)).map(r => r.id))
  if (!removed.size) return { ...s, roles, nodes }
  const roleTeams = s.org.workflowRoleTeams && Object.fromEntries(Object.entries(s.org.workflowRoleTeams).filter(([id]) => !removed.has(id)))
  return {
    ...s, roles, nodes,
    org: { ...s.org, ...(roleTeams ? { workflowRoleTeams: roleTeams } : {}) },
    handoff: s.handoff ? { ...s.handoff, roleIds: s.handoff.roleIds.filter(id => !removed.has(id)) } : s.handoff,
    handoffRoles: s.handoffRoles.filter(h => !removed.has(h.roleId)),
  }
}
/** The rules as saved: chosen people and roles that are no longer in the club are dropped. */
function cleanRules(s: DemoState, settings: OrgSettings): OrgSettings {
  return {
    ...settings,
    ...(settings.eventCreatorIds ? { eventCreatorIds: settings.eventCreatorIds.filter(id => s.people.some(p => p.id === id)) } : {}),
    ...(settings.eventCreatorRoleIds ? { eventCreatorRoleIds: settings.eventCreatorRoleIds.filter(id => s.roles.some(r => r.id === id)) } : {}),
  }
}

/** Settings → Club: name, mission, goals and planning notes. */
export function saveClubProfile(s: DemoState, profile: Partial<ClubProfile>, expected?: Partial<ClubProfile>): DemoState {
  if (whyRefused(s, { type: "saveClubProfile", profile, expected })) return s
  const m = mergedProfile(s, profile)
  return { ...s, org: { ...s.org, name: m.name.trim(), mission: m.mission.trim(), goals: structuredClone(m.goals), workspace: { ...s.org.workspace, planningNotes: m.planningNotes } } }
}
/** Settings → People & teams: the roles (titles, functions, reporting lines, duties; adding open roles and removing unused open ones) and the teams. */
export function saveRoles(s: DemoState, roles: Role[], teams?: WorkflowTeam[], roleTeams?: Record<string, string>): DemoState {
  if (whyRefused(s, { type: "saveRoles", roles, teams, roleTeams })) return s
  const changed = withRoles(s, roles)
  // Teams alone change no role, task or event: nothing to schedule again (the old Workflow › Teams save never touched them either).
  const rolesSame = sameJson(changed.roles, s.roles)
  const next = rolesSame ? s : changed
  const placed = teams !== undefined || roleTeams !== undefined
    ? withTeams(next, teams ?? s.org.workflowTeams ?? [], roleTeams ?? s.org.workflowRoleTeams ?? {}, s.roles)
    : withDefaultTeams(next, s.roles)
  if (rolesSame) return placed
  // A role added while a handoff season is open joins the season.
  return syncSeasonRoles(applySchedule(placed))
}
/** Settings → People & teams → directory: officers' name, email, phone and ASU ID. Nothing else about a person changes here. */
export function saveDirectory(s: DemoState, entries: DirectoryEntry[]): DemoState {
  if (whyRefused(s, { type: "saveDirectory", entries })) return s
  const people = s.people.map(p => {
    const e = entries.find(x => x.id === p.id)
    if (!e) return p
    const v = defined(e)
    return { ...p, ...(v.name !== undefined ? { name: v.name.trim() } : {}), ...(v.email !== undefined ? { email: v.email.trim() } : {}), ...(v.phone !== undefined ? { phone: v.phone.trim() } : {}), ...(v.asuId !== undefined ? { asuId: v.asuId } : {}) }
  })
  return { ...s, people }
}
/**
 * Settings › Permissions: who holds each grantable right, as a map of right → roles (DECISIONS §5). The president only; null goes back to
 * the recommended seats. Explicit snapshots distinguish a custom grant from an inherited recommendation even when the seats coincide.
 */
export function savePermissions(s: DemoState, permissions: PermissionMap | null, explicitOverrides?: true): DemoState {
  if (whyRefused(s, { type: "savePermissions", permissions, explicitOverrides })) return s
  const next = permissions === null ? {} : cleanPermissionMap(s, permissions, explicitOverrides === true)!
  if (sameJson(next, s.org.settings.permissions)) return s
  return { ...s, org: { ...s.org, settings: { ...s.org.settings, permissions: next } } }
}
/** Settings → Reminders: the OrgSettings numbers and the reminder mode. */
export function saveClubRules(s: DemoState, rules: Partial<ClubRules>): DemoState {
  if (whyRefused(s, { type: "saveClubRules", rules })) return s
  const next = { ...s, org: { ...s.org, settings: cleanRules(s, mergeRules(s.org.settings, rules)) } }
  return Object.keys(rules).length === 1 && rules.weeklyReminderEmailLimit !== undefined ? next : applySchedule(next)
}
/** Calendar sync and Meeting time: the viewer's own one-off free and busy half-hours, and nothing else. */
export function saveAvailability(s: DemoState, personId: string, overrides: Record<string, boolean>): DemoState {
  if (whyRefused(s, { type: "saveAvailability", personId, overrides })) return s
  return { ...s, people: s.people.map(p => p.id === personId ? { ...p, availabilityOverrides: { ...overrides } } : p) }
}
/** Calendar sync: the viewer's own calendar link, trimmed; "" removes it and stays "" so an older browser copy is never brought back. */
export function saveCalendarLinkFor(s: DemoState, personId: string, link: string, onlyIfUnset?: true): DemoState {
  if (whyRefused(s, { type: "saveCalendarLink", personId, link, onlyIfUnset })) return s
  const next = link.trim()
  if (s.people.find(p => p.id === personId)?.calendarLink === next) return s
  return { ...s, people: s.people.map(p => p.id === personId ? { ...p, calendarLink: next } : p) }
}
/**
 * The one-time move of a calendar link that an earlier build kept in this browser (src/lib/calendarLink.ts) into the state, for each
 * person who never set one here (`calendarLink` absent). `read` gives the browser copy for a person id. Returns the same object when
 * nothing moves. Only a valid link moves.
 */
export function withLocalCalendarLinks(s: DemoState, read: (personId: string) => string): DemoState {
  if (!Array.isArray(s?.people)) return s
  let moved = false
  const people = s.people.map(p => {
    if (!p || p.calendarLink !== undefined) return p
    const link = read(p.id).trim()
    if (!link || !looksLikeCalendarLink(link)) return p
    moved = true
    return { ...p, calendarLink: link }
  })
  return moved ? { ...s, people } : s
}
/** The store's reducer for the part saves. */
export function applySectionSave(s: DemoState, a: SectionSaveAction): DemoState {
  switch (a.type) {
    case "saveClubProfile": return saveClubProfile(s, a.profile, a.expected)
    case "saveRoles": return saveRoles(s, a.roles, a.teams, a.roleTeams)
    case "saveDirectory": return saveDirectory(s, a.entries)
    case "saveClubRules": return saveClubRules(s, a.rules)
    case "saveReminderDelay":
      if (whyRefused(s, a)) return s
      return { ...s, people: s.people.map(p => p.id === a.personId ? { ...p, latestStartReminderDelay: a.days } : p) }
    case "saveAvailability": return saveAvailability(s, a.personId, a.overrides)
    case "saveCalendarLink": return saveCalendarLinkFor(s, a.personId, a.link, a.onlyIfUnset)
    case "savePermissions": return savePermissions(s, a.permissions, a.explicitOverrides)
    default: return s
  }
}

/**
 * The former one-draft save, kept for older callers and tests; Settings saves each part with the reducers above. It writes the same
 * fields they write, with the same checks (roles: rolesProblem, so an unused open role can be removed here too), and keeps the
 * withdrawn workspace and settings fields as stored.
 */
export function saveClubSettings(s: DemoState, d: ClubDraft, defaults: OrgSettings): DemoState {
  if (!can(s, "club.edit") || !can(s, "roles.edit") || !can(s, "reminders.edit") || validateClub(d) || validateDefaults(defaults, s)) return s
  // Leads may add vacant roles and update the shared officer directory, but cannot move officers or change private profile fields.
  if (rolesProblem(s, d.roles) || d.people.some(p => !s.people.some(old => old.id === p.id && old.roleId === p.roleId))) return s
  const people = s.people.map(p => {
    const edited = d.people.find(candidate => candidate.id === p.id)
    return edited ? { ...p, name: edited.name.trim(), email: edited.email.trim(), phone: edited.phone.trim(), asuId: edited.asuId ?? "" } : p
  })
  const next = withRoles(s, d.roles)
  const settings = cleanRules(s, mergeRules(s.org.settings, { ...defaults, silenceProtocol: defaults.silenceProtocol }))
  // A role added while a handoff season is open joins the season.
  return syncSeasonRoles(applySchedule({ ...next, org: { ...next.org, name: d.name.trim(), mission: d.mission.trim(), goals: d.goals, workspace: { ...s.org.workspace, planningNotes: d.workspace.planningNotes }, settings }, people }))
}

/** The president edits the club's event workflow. It applies to events made from now on; events already made keep their steps. */
export function saveWorkflow(s: DemoState, steps: StepTemplate[], branches = s.org.eventWorkflow?.branches): DemoState {
  if (!can(s, "workflow.edit") || validateWorkflow(steps, s.roles, branches)) return s
  const owned = withOwners(steps, s.roles)
  return { ...s, org: { ...s.org, eventWorkflow: { steps: owned, ...(branches ? { branches: structuredClone(branches) } : {}), updatedOn: s.today, summary: describeWorkflow(owned) } } }
}
/** Back to the standard event workflow. */
export function resetWorkflow(s: DemoState): DemoState {
  if (!can(s, "workflow.edit")) return s
  const { eventWorkflow: _gone, ...org } = s.org
  return { ...s, org }
}

/** A person's own preferences (or, with the club's invite code, a joining member's). One-off availability is saveAvailability's and is kept. */
export function saveProfile(s: DemoState, action: ProfileSaveAction): DemoState
export function saveProfile(s: DemoState, personId: string, patch: ProfilePatch, invite?: string): DemoState
export function saveProfile(s: DemoState, input: ProfileSaveAction | string, full?: ProfilePatch, invite?: string): DemoState {
  const action: ProfileSaveAction = typeof input === "string" ? { type: "saveProfile", personId: input, patch: full!, invite } : input
  if (whyRefused(s, action)) return s
  const { personId, patch } = action
  const person = s.people.find(p => p.id === personId)!
  const filled = action.fieldsOnly ? { ...profilePatch(person), ...defined(patch) } : action.patch
  const clean: ProfilePatch = { asuId: filled.asuId ?? "", name: filled.name.trim(), email: filled.email.trim(), phone: filled.phone.trim(), channels: filled.channels, remindAt: filled.remindAt, busyWeeks: [...new Set(filled.busyWeeks)], careerGoal: filled.careerGoal, interests: filled.interests, expectations: filled.expectations, personalBufferDays: filled.personalBufferDays, personalBufferEnabled: filled.personalBufferEnabled, latestStartExtraWorkdays: filled.latestStartExtraWorkdays, freeSlots: filled.freeSlots, weeklyAvailabilityHistory: filled.weeklyAvailabilityHistory ?? [] }
  const completion = action.fieldsOnly && action.acceptedPolicyVersion ? {
    accountSetup: undefined,
    setupCompletedOn: s.today,
    reminderEmailConsent: { policyVersion: action.acceptedPolicyVersion, acceptedOn: s.today },
  } : {}
  const changed = action.fieldsOnly
    ? { ...Object.fromEntries(Object.keys(defined(patch)).filter(key => Object.hasOwn(clean, key)).map(key => [key, clean[key as keyof ProfilePatch]])), ...completion }
    : { ...clean, ...(!person.accountSetup ? { setupCompletedOn: s.today } : {}) }
  if (action.fieldsOnly && Object.entries(changed).every(([key, value]) => sameJson(person[key as keyof Person], value))) return s
  const next = { ...s, people: s.people.map(p => p.id === personId ? { ...p, ...changed } : p) }
  return action.fieldsOnly && Object.keys(changed).every(key => key === "latestStartExtraWorkdays" || key === "remindAt") ? next : applySchedule(next)
}

/**
 * The participant's own club from setup. `rawEvent` null (or undefined) means the first event was skipped: no setup event, and the
 * event date is not checked; everything else in setup still applies. Previews (the first-event chain) use this on its own.
 * `reminderMode` is stored as org.settings.reminderMode. Without one (null or undefined) the new club gets DEFAULT_REMINDER_MODE,
 * "I review, Platypus sends" (S2, Juanxi 2026-11-22); a club set up again never keeps an older answer. Any other value refuses the setup.
 */
export function completeSetup(s: DemoState, d: ClubDraft, rawEvent: unknown, eventDate: string, inviteCode: string, taskDueDays?: number, clubBufferBusinessDays?: number, workflow?: StepTemplate[], requestedMode?: ReminderMode | LegacyReminderMode | null, branches?: WorkflowBranch[]): DemoState {
  const planned = rawEvent !== null && rawEvent !== undefined
  if (!canLead(s) || validateClub(d) || (planned && (!validDate(eventDate) || eventDate < s.today)) || !/^[a-f0-9-]{36}$/i.test(inviteCode)) return s
  // The withdrawn "I review, then I send" (an older client, or a club set up again) becomes "I review, then Platypus sends" (DECISIONS §7a).
  const reminderMode = requestedMode === undefined || requestedMode === null ? requestedMode : currentReminderMode(requestedMode)
  if (requestedMode !== undefined && requestedMode !== null && !reminderMode) return s
  if (taskDueDays !== undefined && !validTaskDueDays(taskDueDays)) return s
  // The same days early Settings accepts (0 to 10); the walkthrough's buttons are only quick picks.
  if (clubBufferBusinessDays !== undefined && !validClubBuffer(clubBufferBusinessDays)) return s
  if (workflow && validateWorkflow(workflow, d.roles, branches)) return s
  let event: Event | null = null
  if (planned) {
    const op = sanitizeOps([rawEvent], s)[0]
    if (op?.op !== "create_event") return s
    const { op: _kind, ...fields } = op
    event = { ...fields, id: `setup-event-${s.org.id}`, date: eventDate, goalId: d.goals[0]?.id ?? null, playbookId: "seo-event", ...(branches ? { workflowBranches: structuredClone(branches) } : {}) }
  }
  const roles = orderRoles(d.roles.map(r => ({ ...r, displayName: r.displayName.trim() })))
  const president = roles.find(r => r.fn === "president")!
  // The founder has finished their setup: they hold their seat (src/data/seats.ts). Officers they named join later, on their own welcome.
  const people = d.people.map(p => ({ ...p, name: p.name.trim(), ...(p.id === president.holderId ? { setupCompletedOn: p.setupCompletedOn ?? s.today } : {}) }))
  const steps = workflow ? withOwners(workflow, roles) : undefined
  const nodes = event ? buildEventNodes(event, roles, steps ? { steps, branches } : {}).map(n => ({ ...n, assignedOn: s.today, ownerVersion: 0 })) : []
  // A confirmed new workspace must not inherit the withdrawn prototype's archived identity.
  // The Provider backs up the prior complete business snapshot before allowing this action.
  const cleanWorkspace = { ...s }, cleanOrg = { ...s.org }
  delete cleanWorkspace.matching
  delete cleanWorkspace.matchingContext
  delete cleanWorkspace.deletedEvent
  delete cleanWorkspace.taskEmails
  delete cleanWorkspace.activity // a new club starts a new activity record (R0); the prior club's events are not carried over
  delete cleanWorkspace.cheers // and no cheers from the prior club (R1)
  delete cleanWorkspace.learning // nor the prior club's people's learning progress (option B)
  // Nor the prior club's Playbook (its authors, votes and reads are the prior club's people), its earlier handoff rounds
  // (they would feed "Start from your handoff notes") or its onboarding checklist (role IDs). Role terms restart from the new holders.
  delete cleanWorkspace.playbook
  delete cleanWorkspace.handoffHistory
  delete cleanWorkspace.presidentHandoffReviews
  delete cleanOrg.onboardingChecklist
  // A new club starts with the default handover reading list (the six school documents), not the prior club's links.
  delete cleanOrg.handoverReadings
  delete cleanOrg.matchingWorkspaceId
  // A deliberately new workspace starts its own template library and team IDs.
  delete cleanOrg.workflowTemplates
  delete cleanOrg.defaultWorkflowTemplateId
  delete cleanOrg.workflowTeams
  delete cleanOrg.workflowPresetTeamIds
  delete cleanOrg.workflowRoleTeams
  delete cleanOrg.lastTeamDeletion
  delete cleanOrg.board
  const settings: OrgSettings = {
    ...structuredClone(DEFAULT_ORG_SETTINGS),
    reminderMode: reminderMode ?? DEFAULT_REMINDER_MODE,
    ...(taskDueDays !== undefined ? { taskDueDays } : {}),
    ...(clubBufferBusinessDays !== undefined ? { clubBufferBusinessDays } : {}),
  }
  return applySchedule({ ...cleanWorkspace, viewerId: president.holderId!, org: { ...cleanOrg, name: d.name.trim(), mission: d.mission.trim(), goals: d.goals.map(g => ({ ...g, current: 0 })), workspace: d.workspace, setupCompletedOn: s.today, inviteCode, ...(steps ? { eventWorkflow: { steps, ...(branches ? { branches: structuredClone(branches) } : {}), updatedOn: s.today, summary: describeWorkflow(steps) } } : { eventWorkflow: undefined }), settings }, roles, people, events: event ? [event] : [], nodes, nudges: [], contributions: [], contacts: [], organizations: [], interactions: [], funding: [], handoff: null, handoffRoles: [], roleTerms: [], archivedRoles: [], feedback: [], changeSets: [], extensionRequests: [], notifications: [], silenceCases: [], protocolLog: [], officerGrants: [] })
}

/**
 * Start workspace (P3-A): the participant's club from setup, plus the sample scenario (three event templates, board tasks, risks, school-rule Playbook questions,
 * funding, contacts, handoff season) moved onto the participant's roles and officers. A refused setup changes nothing.
 */
export function startWorkspace(s: DemoState, d: ClubDraft, rawEvent: unknown, eventDate: string, inviteCode: string, taskDueDays?: number, clubBufferBusinessDays?: number, workflow?: StepTemplate[], reminderMode?: ReminderMode | LegacyReminderMode | null, branches?: WorkflowBranch[], withSample = true): DemoState {
  const club = completeSetup(s, d, rawEvent, eventDate, inviteCode, taskDueDays, clubBufferBusinessDays, workflow, reminderMode, branches)
  if (club === s || !withSample) return club
  const sample = seedDemo(club.today, "v2")
  // Sample task IDs can repeat in a new club. Give its private drafts and signed task links a fresh key.
  return withSampleScenario({ ...club, demoLinkKey: sample.demoLinkKey }, sample)
}

export const clubDraft = (s: DemoState): ClubDraft => structuredClone({ name: s.org.name, mission: s.org.mission, goals: s.org.goals, roles: s.roles, people: s.people, workspace: s.org.workspace })
export const profilePatch = (p: Person): ProfilePatch => ({ name: p.name, email: p.email, phone: p.phone, channels: p.channels, remindAt: p.remindAt, busyWeeks: p.busyWeeks, careerGoal: p.careerGoal, interests: p.interests, expectations: p.expectations, personalBufferDays: p.personalBufferDays, personalBufferEnabled: p.personalBufferEnabled, latestStartExtraWorkdays: p.latestStartExtraWorkdays, freeSlots: p.freeSlots, weeklyAvailabilityHistory: p.weeklyAvailabilityHistory ?? [], asuId: p.asuId ?? "" })
