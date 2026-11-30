import { TASK_DUE_CHOICES } from "../engine/taskDates"
import type { DemoState, Event, StepTemplate, Goal, OrgSettings, Person, ReminderMode, Role, RoleFunction, WorkflowBranch, WorkspaceConfig } from "./types"
import { DEFAULT_REMINDER_MODE, isReminderMode } from "./reminderMode"
import { MAX_DUTIES, MAX_ROLES, hasReportingLoop, orderRoles } from "./structure"
import type { CommandOp } from "../lib/commands"
import { sanitizeOps, validDate } from "../lib/commands"
import { canLead } from "./changeReview"
import { isOfficer } from "./permissions"
import { syncSeasonRoles } from "./handoff"
import { applySchedule } from "../engine/schedule"
import { buildEventNodes } from "../engine/playbooks"
import { MAX_STEPS, PHASE_LIST, checkWorkflow, describeWorkflow, withOwners } from "../engine/workflow"
import { seedDemo } from "./seed"
import { withSampleScenario } from "./sampleScenario"

export const ROLE_FUNCTIONS: { value: RoleFunction; label: string }[] = [
  { value: "president", label: "President" }, { value: "vice_president", label: "Vice president" },
  { value: "finance", label: "Finance" }, { value: "programs", label: "Programs" },
  { value: "marketing", label: "Marketing" }, { value: "outreach", label: "Outreach" },
  { value: "secretary", label: "Secretary" }, { value: "membership", label: "Membership" },
  { value: "advisor", label: "Advisor" },
]
export type ClubDraft = { name: string; mission: string; goals: Goal[]; roles: Role[]; people: Person[]; workspace: WorkspaceConfig }
export type ProfilePatch = Pick<Person, "name" | "email" | "phone" | "channels" | "remindAt" | "busyWeeks" | "careerGoal" | "interests" | "expectations" | "personalBufferDays" | "personalBufferEnabled" | "freeSlots" | "availabilityOverrides" | "weeklyAvailabilityHistory" | "asuId">
/** How early the club finishes before the real deadline, in working days (Setup question). */
export const BUFFER_CHOICES = [1, 2, 3, 5, 7] as const
export type FirstEvent = Extract<CommandOp, { op: "create_event" }>
const nonempty = (s: unknown, max: number) => typeof s === "string" && !!s.trim() && s.trim().length <= max
export const webLink = (s: string) => { try { return ["http:", "https:"].includes(new URL(s).protocol) } catch { return false } }
export const minutes = (s: string): number => /^([01]\d|2[0-3]):[0-5]\d$/.test(s) ? Number(s.slice(0, 2)) * 60 + Number(s.slice(3)) : NaN
const validFreeSlots = (slots: unknown): slots is Person["freeSlots"] => Array.isArray(slots) && slots.length <= 120 && slots.every(f => !!f && Number.isInteger(f.day) && f.day >= 0 && f.day <= 6 && Number.isFinite(minutes(f.from)) && Number.isFinite(minutes(f.to)) && minutes(f.to) > minutes(f.from))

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
  if (new Set(roles.filter(r => r.holderId).map(r => r.holderId)).size !== roles.filter(r => r.holderId).length) return "Each officer holds one role in this demo."
  if (people.some(p => isOfficer(p) && !roles.some(r => r.id === p.roleId && r.holderId === p.id))) return "Match every officer to their own role."
  if (roles.some(r => r.duties !== undefined && (typeof r.duties !== "string" || r.duties.length > MAX_DUTIES))) return `Keep each role's duties under ${MAX_DUTIES} characters.`
  if (roles.some(r => r.reportsToId && (r.reportsToId === r.id || !roles.some(x => x.id === r.reportsToId))) || hasReportingLoop(roles)) return "Each role reports to a different, existing role, with no loops."
  return null
}
export function validateProfile(p: ProfilePatch): string | null {
  if (!nonempty(p.name, 80) || !/^[^\s@]+@example\.org$/i.test(p.email)) return "Enter a fictional name and an example.org demo email."
  const phone = p.phone.replace(/[ ()+-]/g, "")
  if (phone && !/^(1)?[2-9]\d{2}55501\d{2}$/.test(phone)) return "Leave the number blank or use a fictional US 555-01xx number."
  if (p.asuId && !/^9999\d{6}$/.test(p.asuId)) return "Leave the ASU ID blank or use a fictional 10-digit one starting with 9999."
  if (!Array.isArray(p.channels) || !p.channels.length || new Set(p.channels).size !== p.channels.length || p.channels.some(c => !["whatsapp", "sms", "email"].includes(c)) || !["morning", "evening"].includes(p.remindAt)) return "Choose a preferred channel and morning/evening reminder time."
  if (!Array.isArray(p.busyWeeks) || p.busyWeeks.length > 20 || p.busyWeeks.some(d => !validDate(d) || new Date(d + "T12:00:00Z").getUTCDay() !== 1)) return "Choose valid busy weeks, beginning on Monday."
  if (![p.careerGoal, p.interests, p.expectations].every(v => typeof v === "string" && v.length <= 500)) return "Keep each profile note under 500 characters."
  if (!Number.isInteger(p.personalBufferDays) || p.personalBufferDays < 0 || p.personalBufferDays > 5 || typeof p.personalBufferEnabled !== "boolean") return "Extra days must be between zero and five working days."
  if (!validFreeSlots(p.freeSlots)) return "Each free slot needs a weekday and an end time later than its start."
  if (p.availabilityOverrides !== undefined && (typeof p.availabilityOverrides !== "object" || Object.keys(p.availabilityOverrides).length > 2_000 || Object.entries(p.availabilityOverrides).some(([key, value]) => !/^\d{4}-\d{2}-\d{2}:\d{1,2}$/.test(key) || typeof value !== "boolean"))) return "Weekly exceptions need valid dates and times."
  if (p.weeklyAvailabilityHistory !== undefined && (!Array.isArray(p.weeklyAvailabilityHistory) || p.weeklyAvailabilityHistory.length > 200 || p.weeklyAvailabilityHistory.some(v => !v || !validDate(v.startsOn) || !validFreeSlots(v.freeSlots)))) return "Weekly schedule history needs valid effective dates and times."
  return null
}
export function validateClub(d: ClubDraft): string | null {
  if (!nonempty(d.name, 80) || !nonempty(d.mission, 300)) return "Enter a club name and mission (up to 300 characters)."
  if (!Array.isArray(d.people) || !d.people.some(isOfficer) || d.people.filter(isOfficer).length > MAX_ROLES || new Set(d.people.map(p => p.id)).size !== d.people.length || new Set(d.people.map(p => p.name.toLowerCase().trim())).size !== d.people.length) return "Use distinct fictional officers (a name can be used once)."
  for (const p of d.people) { const error = validateProfile(p); if (error) return error }
  return validateGoals(d.goals) ?? validateRoles(d.roles, d.people) ?? validateWorkspace(d.workspace)
}

export function validateDefaults(d: OrgSettings): string | null {
  const p = d.silenceProtocol
  if (!Number.isInteger(d.clubBufferBusinessDays) || d.clubBufferBusinessDays < 0 || d.clubBufferBusinessDays > 10) return "Days early must be zero to ten working days."
  if (!Array.isArray(p?.nudgeDays) || p.nudgeDays.length !== 2 || ![...p.nudgeDays, p.presidentDay, p.reassignDay, p.retroDay].every(n => Number.isInteger(n) && n >= 1 && n <= 30) || !(p.nudgeDays[0] < p.nudgeDays[1] && p.nudgeDays[1] < p.presidentDay && p.presidentDay < p.reassignDay && p.reassignDay < p.retroDay)) return `Follow-up days must increase: private check (after day ${p.nudgeDays[1]}), temporary owner, recovery.`
  if (!Number.isInteger(d.maxRemindersPerTask) || d.maxRemindersPerTask < 1 || d.maxRemindersPerTask > 3) return "Keep the reminder limit between one and three."
  if (d.sendMode !== "review" || d.quietHours.from !== "22:00" || d.quietHours.to !== "08:00") return "This demo keeps review-before-send and quiet hours from 10 pm to 8 am."
  if (d.taskDueDays !== undefined && !(TASK_DUE_CHOICES as readonly number[]).includes(d.taskDueDays)) return "Choose 3, 5 or 7 days for a usual task."
  if (d.eventCreators !== undefined && !["leads", "everyone", "chosen"].includes(d.eventCreators)) return "Choose who can create events."
  if (d.eventCreatorIds !== undefined && (!Array.isArray(d.eventCreatorIds) || d.eventCreatorIds.length > 20 || d.eventCreatorIds.some(id => typeof id !== "string"))) return "Choose officers from the list."
  return null
}

export function saveClubSettings(s: DemoState, d: ClubDraft, defaults: OrgSettings): DemoState {
  if (!canLead(s) || validateClub(d) || validateDefaults(defaults)) return s
  // Leads may add vacant roles and update the shared officer directory, but cannot remove existing roles, move officers, or change private profile fields.
  if (!s.roles.every(old => d.roles.some(r => r.id === old.id && r.holderId === old.holderId)) || d.people.some(p => !s.people.some(old => old.id === p.id && old.roleId === p.roleId))) return s
  // A closed role stays closed: a draft (or an Undo) from before the close cannot add it back.
  if (d.roles.some(r => s.archivedRoles.some(a => a.id === r.id))) return s
  // Roles keep their old titles (Handoff stage 6): a rename adds the old one with today's date. The history is the club's record, so it is never taken from the form.
  const roles = orderRoles(d.roles.map(r => {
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
  const people = s.people.map(p => {
    const edited = d.people.find(candidate => candidate.id === p.id)
    return edited ? { ...p, name: edited.name.trim(), email: edited.email.trim(), phone: edited.phone.trim(), asuId: edited.asuId ?? "" } : p
  })
  const nodes = s.nodes.map(n => {
    const oldRole = s.roles.find(r => r.holderId === n.ownerId)
    const nextRole = roles.find(r => r.id === oldRole?.id)
    return nextRole && n.fn === oldRole?.fn ? { ...n, fn: nextRole.fn } : n
  })
  const settings = { ...defaults, ...(defaults.eventCreatorIds ? { eventCreatorIds: defaults.eventCreatorIds.filter(id => s.people.some(p => p.id === id)) } : {}) }
  // A role added while a handoff season is open joins the season.
  return syncSeasonRoles(applySchedule({ ...s, org: { ...s.org, name: d.name.trim(), mission: d.mission.trim(), goals: d.goals, workspace: d.workspace, settings }, people, roles, nodes }))
}

/** The president edits the club's event workflow. It applies to events made from now on; events already made keep their steps. */
export function saveWorkflow(s: DemoState, steps: StepTemplate[], branches = s.org.eventWorkflow?.branches): DemoState {
  if (!canLead(s) || validateWorkflow(steps, s.roles, branches)) return s
  const owned = withOwners(steps, s.roles)
  return { ...s, org: { ...s.org, eventWorkflow: { steps: owned, ...(branches ? { branches: structuredClone(branches) } : {}), updatedOn: s.today, summary: describeWorkflow(owned) } } }
}
/** Back to the standard event workflow. */
export function resetWorkflow(s: DemoState): DemoState {
  if (!canLead(s)) return s
  const { eventWorkflow: _gone, ...org } = s.org
  return { ...s, org }
}

export function saveProfile(s: DemoState, personId: string, patch: ProfilePatch, invite?: string): DemoState {
  if ((personId !== s.viewerId && invite !== s.org.inviteCode) || validateProfile(patch) || !s.people.some(p => p.id === personId) || s.people.some(p => p.id !== personId && p.name.toLowerCase() === patch.name.trim().toLowerCase())) return s
  const clean: ProfilePatch = { asuId: patch.asuId ?? "", name: patch.name.trim(), email: patch.email.trim(), phone: patch.phone.trim(), channels: patch.channels, remindAt: patch.remindAt, busyWeeks: [...new Set(patch.busyWeeks)], careerGoal: patch.careerGoal, interests: patch.interests, expectations: patch.expectations, personalBufferDays: patch.personalBufferDays, personalBufferEnabled: patch.personalBufferEnabled, freeSlots: patch.freeSlots, availabilityOverrides: patch.availabilityOverrides ?? {}, weeklyAvailabilityHistory: patch.weeklyAvailabilityHistory ?? [] }
  return applySchedule({ ...s, people: s.people.map(p => p.id === personId ? { ...p, ...clean, setupCompletedOn: s.today } : p) })
}

/**
 * The participant's own club from setup. `rawEvent` null (or undefined) means the first event was skipped: no setup event, and the
 * event date is not checked; everything else in setup still applies. Previews (the first-event chain) use this on its own.
 * `reminderMode` is stored as org.settings.reminderMode. Without one (null or undefined) the new club gets DEFAULT_REMINDER_MODE,
 * "I review, Platypus sends" (S2, Juanxi 2026-11-22); a club set up again never keeps an older answer. Any other value refuses the setup.
 */
export function completeSetup(s: DemoState, d: ClubDraft, rawEvent: unknown, eventDate: string, inviteCode: string, taskDueDays?: number, clubBufferBusinessDays?: number, workflow?: StepTemplate[], reminderMode?: ReminderMode | null, branches?: WorkflowBranch[]): DemoState {
  const planned = rawEvent !== null && rawEvent !== undefined
  if (!canLead(s) || validateClub(d) || (planned && (!validDate(eventDate) || eventDate < s.today)) || !/^[a-f0-9-]{36}$/i.test(inviteCode)) return s
  if (reminderMode !== undefined && reminderMode !== null && !isReminderMode(reminderMode)) return s
  if (taskDueDays !== undefined && !(TASK_DUE_CHOICES as readonly number[]).includes(taskDueDays)) return s
  if (clubBufferBusinessDays !== undefined && !(BUFFER_CHOICES as readonly number[]).includes(clubBufferBusinessDays)) return s
  if (workflow && validateWorkflow(workflow, d.roles, branches)) return s
  let event: Event | null = null
  if (planned) {
    const op = sanitizeOps([rawEvent], s)[0]
    if (op?.op !== "create_event") return s
    const { op: _kind, ...fields } = op
    event = { ...fields, id: `setup-event-${s.org.id}`, date: eventDate, goalId: d.goals[0]?.id ?? null, playbookId: "seo-event", ...(branches ? { workflowBranches: structuredClone(branches) } : {}) }
  }
  const people = d.people.map(p => ({ ...p, name: p.name.trim() }))
  const roles = orderRoles(d.roles.map(r => ({ ...r, displayName: r.displayName.trim() })))
  const president = roles.find(r => r.fn === "president")!
  const steps = workflow ? withOwners(workflow, roles) : undefined
  const nodes = event ? buildEventNodes(event, roles, steps ? { steps, branches } : {}).map(n => ({ ...n, assignedOn: s.today, ownerVersion: 0 })) : []
  // A confirmed new workspace must not inherit the withdrawn prototype's archived identity.
  // The Provider backs up the prior complete business snapshot before allowing this action.
  const cleanWorkspace = { ...s }, cleanOrg = { ...s.org }
  delete cleanWorkspace.matching
  delete cleanWorkspace.matchingContext
  delete cleanWorkspace.activity // a new club starts a new activity record (R0); the prior club's events are not carried over
  delete cleanWorkspace.cheers // and no cheers from the prior club (R1)
  delete cleanWorkspace.learning // nor the prior club's people's learning progress (option B)
  // Nor the prior club's Playbook (its authors, votes and reads are the prior club's people), its earlier handoff rounds
  // (they would feed "Start from your handoff notes") or its onboarding checklist (role IDs). Role terms restart from the new holders.
  delete cleanWorkspace.playbook
  delete cleanWorkspace.handoffHistory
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
  const { reminderMode: _earlier, matchingMode: _matchingMode, eventCreatorIds: earlierCreators, ...rest } = s.org.settings; void _earlier; void _matchingMode
  // Chosen event creators are people: keep only those who are in the new club.
  const creators = earlierCreators?.filter(id => people.some(p => p.id === id))
  const kept = { ...rest, ...(creators ? { eventCreatorIds: creators } : {}) }
  return applySchedule({ ...cleanWorkspace, viewerId: president.holderId!, org: { ...cleanOrg, name: d.name.trim(), mission: d.mission.trim(), goals: d.goals.map(g => ({ ...g, current: 0 })), workspace: d.workspace, setupCompletedOn: s.today, inviteCode, ...(steps ? { eventWorkflow: { steps, ...(branches ? { branches: structuredClone(branches) } : {}), updatedOn: s.today, summary: describeWorkflow(steps) } } : { eventWorkflow: undefined }), settings: { ...kept, reminderMode: reminderMode ?? DEFAULT_REMINDER_MODE, ...(taskDueDays ? { taskDueDays } : {}), ...(clubBufferBusinessDays !== undefined ? { clubBufferBusinessDays } : {}) } }, roles, people, events: event ? [event] : [], nodes, nudges: [], contributions: [], contacts: [], organizations: [], interactions: [], funding: [], handoff: null, handoffRoles: [], roleTerms: [], archivedRoles: [], feedback: [], changeSets: [], extensionRequests: [], notifications: [], silenceCases: [], protocolLog: [], officerGrants: [] })
}

/**
 * Start workspace (P3-A): the participant's club from setup, plus the sample scenario (three event templates, board tasks, risks, school-rule Playbook questions,
 * funding, contacts, handoff season) moved onto the participant's roles and officers. A refused setup changes nothing.
 */
export function startWorkspace(s: DemoState, d: ClubDraft, rawEvent: unknown, eventDate: string, inviteCode: string, taskDueDays?: number, clubBufferBusinessDays?: number, workflow?: StepTemplate[], reminderMode?: ReminderMode | null, branches?: WorkflowBranch[]): DemoState {
  const club = completeSetup(s, d, rawEvent, eventDate, inviteCode, taskDueDays, clubBufferBusinessDays, workflow, reminderMode, branches)
  return club === s ? s : withSampleScenario(club, seedDemo(club.today, "v2"))
}

export const clubDraft = (s: DemoState): ClubDraft => structuredClone({ name: s.org.name, mission: s.org.mission, goals: s.org.goals, roles: s.roles, people: s.people, workspace: s.org.workspace })
export const profilePatch = (p: Person): ProfilePatch => ({ name: p.name, email: p.email, phone: p.phone, channels: p.channels, remindAt: p.remindAt, busyWeeks: p.busyWeeks, careerGoal: p.careerGoal, interests: p.interests, expectations: p.expectations, personalBufferDays: p.personalBufferDays, personalBufferEnabled: p.personalBufferEnabled, freeSlots: p.freeSlots, availabilityOverrides: p.availabilityOverrides ?? {}, weeklyAvailabilityHistory: p.weeklyAvailabilityHistory ?? [], asuId: p.asuId ?? "" })
