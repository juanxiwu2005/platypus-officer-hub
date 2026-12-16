import { afterEach, describe, expect, it } from "vitest"
import { seedDemo } from "../data/seed"
import { buildExport, loadState, reducer, STORAGE_KEY, STUDY_ACTION_NAMES, withOrgSettingsDefaults } from "../data/store"
import {
  LEADS_ONLY_MESSAGE, clubDraft, directoryProblem, mergeRules, profilePatch, saveAvailability, saveClubProfile, saveClubRules, saveClubSettings,
  saveDirectory, saveProfile, saveRoles, validateDefaults, whyRefused, withPreferredChannel,
} from "../data/settings"
import {
  CLUB_BUFFER_PRESETS, CLUB_BUFFER_RANGE, DEFAULT_CLUB_BUFFER_DAYS, DEFAULT_EVENT_CREATORS, DEFAULT_ORG_SETTINGS, DEFAULT_TASK_DUE_DAYS, MISSING_REMINDER_MODE_MEANS,
  PERSON_WEEKLY_EMAIL_LIMIT, effectiveReminderMode, reminderCap, withSettingsDefaults,
} from "../data/settingsDefaults"
import { PERSON_WEEKLY_EMAIL_LIMIT as POLICY_WEEKLY } from "../reminders/policy"
import { newRole } from "../data/structure"
import { ensureWorkflowPresetTeams } from "../data/workflowTeamDefaults"
import { taskDueDays, TASK_DUE_CHOICES } from "../engine/taskDates"
import { freshDraft } from "../onboarding/draft"
import { linkKey, oldLinkKey, readCalendarLink, saveCalendarLink } from "../lib/calendarSync"
import type { DemoState, LogEntry, OrgSettings } from "../data/types"

/** Settings overhaul ④B and ⑥B (2026-12-02): one reducer per part of Settings, one home for defaults. Fictional seed club only. */
import { applyForPerson } from "../server/core"
const base = () => seedDemo("2026-10-22")
const asMaya = (s: DemoState): DemoState => ({ ...s, viewerId: "maya" })
afterEach(() => localStorage.clear())

describe("saveClubProfile", () => {
  it("changes only the name, mission, goals and planning notes", () => {
    const s = base()
    const next = saveClubProfile(s, { name: "  Fictional Founders  ", mission: "Build things.", planningNotes: "Short notes.", goals: [] })
    expect(next.org).toMatchObject({ name: "Fictional Founders", mission: "Build things.", goals: [] })
    expect(next.org.workspace).toEqual({ ...s.org.workspace, planningNotes: "Short notes." })
    expect(next.org.settings).toBe(s.org.settings)
    expect(next.roles).toBe(s.roles); expect(next.people).toBe(s.people); expect(next.nodes).toBe(s.nodes)
  })
  it("keeps the fields it is not given, and refuses an empty name with its own message", () => {
    const s = base()
    expect(saveClubProfile(s, { mission: "Only the mission." }).org).toMatchObject({ name: s.org.name, mission: "Only the mission.", goals: s.org.goals })
    expect(whyRefused(s, { type: "saveClubProfile", profile: { name: " " } })).toEqual({ reason: "invalid", message: "Enter a club name (up to 80 characters)." })
    expect(saveClubProfile(s, { name: " " })).toBe(s)
    expect(whyRefused(s, { type: "saveClubProfile", profile: { planningNotes: "x".repeat(2001) } })?.message).toMatch(/2,000/)
  })
  it("ignores a stored withdrawn link that no longer passes the old check", () => {
    const s = base(), old = { ...s, org: { ...s.org, workspace: { ...s.org.workspace, calendarUrl: "not a link" } } }
    expect(saveClubProfile(old, { name: "Renamed Club" }).org.name).toBe("Renamed Club")
  })
  it("is refused for officers who are not the president or VP, with the reason", () => {
    const s = asMaya(base())
    expect(whyRefused(s, { type: "saveClubProfile", profile: { name: "Mine" } })).toEqual({ reason: "denied", message: LEADS_ONLY_MESSAGE })
    expect(saveClubProfile(s, { name: "Mine" })).toBe(s)
  })
})

describe("saveRoles", () => {
  it("saves roles only and keeps rename history", () => {
    const s = base(), roles = structuredClone(s.roles)
    roles.find(r => r.id === "r-fin")!.displayName = "VP of Finance"
    const next = saveRoles(s, roles)
    expect(next.roles.find(r => r.id === "r-fin")).toMatchObject({ displayName: "VP of Finance", formerNames: [{ name: "Treasurer", until: s.today }] })
    expect(next.people).toBe(s.people); expect(next.org.name).toBe(s.org.name); expect(next.org.settings).toBe(s.org.settings)
  })
  it("S2: an open role added and saved can be removed and saved again", () => {
    const s = base(), added = newRole("Community Lead", "r-pres")
    const saved = saveRoles(s, [...s.roles, added])
    expect(saved.roles.some(r => r.id === added.id)).toBe(true)
    // A reload groups every role into a team automatically: that grouping belongs to the role and does not block removing it.
    const reloaded = ensureWorkflowPresetTeams(saved)
    const removed = saveRoles(reloaded, reloaded.roles.filter(r => r.id !== added.id))
    expect(whyRefused(reloaded, { type: "saveRoles", roles: reloaded.roles.filter(r => r.id !== added.id) })).toBeNull()
    expect(removed.roles.map(r => r.id)).toEqual(s.roles.map(r => r.id))
    expect(Object.keys(removed.org.workflowRoleTeams ?? {})).not.toContain(added.id)
    // The former one-draft save follows the same rule.
    const d = clubDraft(saved); d.roles = d.roles.filter(r => r.id !== added.id)
    expect(saveClubSettings(saved, d, saved.org.settings).roles.some(r => r.id === added.id)).toBe(false)
  })
  it("S2: an open role added during a handoff season leaves the season again when removed", () => {
    const s = seedDemo(undefined, "v2"), added = newRole("Community Lead", "r-pres")
    const saved = saveRoles(s, [...s.roles, added])
    expect(saved.handoff?.roleIds).toContain(added.id)
    const removed = saveRoles(saved, saved.roles.filter(r => r.id !== added.id))
    expect(removed.handoff?.roleIds).not.toContain(added.id)
    expect(removed.handoffRoles.some(h => h.roleId === added.id)).toBe(false)
  })
  it("refuses removing an open role something still points at, and points to Close role", () => {
    const s = base(), added = newRole("Community Lead", "r-pres")
    const saved = saveRoles(s, [...s.roles, added])
    const used = { ...saved, nodes: saved.nodes.map((n, i) => i === 0 ? { ...n, consultedRoleIds: [added.id] } : n) }
    const why = whyRefused(used, { type: "saveRoles", roles: s.roles })
    expect(why).toMatchObject({ reason: "invalid" })
    expect(why?.message).toMatch(/Community Lead is still used by tasks\. Use Close role/)
    expect(saveRoles(used, s.roles)).toBe(used)
  })
  it("refuses removing a role someone holds, the president, or a role others report to", () => {
    const s = base()
    expect(whyRefused(s, { type: "saveRoles", roles: s.roles.filter(r => r.id !== "r-fin") })?.message).toMatch(/Treasurer has an officer/)
    expect(whyRefused(s, { type: "saveRoles", roles: s.roles.filter(r => r.id !== "r-pres") })?.message).toMatch(/president role always stays/)
    const boss = newRole("Outreach Director", "r-pres"), helper = newRole("Outreach Helper", boss.id)
    const saved = saveRoles(s, [...s.roles, boss, helper])
    expect(whyRefused(saved, { type: "saveRoles", roles: saved.roles.filter(r => r.id !== boss.id) })?.message).toMatch(/roles that report to it/)
  })
  it("does not move officers or bring a closed role back", () => {
    const s = base(), roles = structuredClone(s.roles)
    roles.find(r => r.id === "r-sec")!.holderId = null
    expect(whyRefused(s, { type: "saveRoles", roles })?.message).toMatch(/Handoff/)
    const added = { ...newRole("Taken", "r-pres"), holderId: "priya" }
    expect(whyRefused(s, { type: "saveRoles", roles: [...s.roles, added] })?.message).toMatch(/Handoff/)
    const closed = { ...s, archivedRoles: [{ ...newRole("Old", "r-pres"), id: "r-old", archivedOn: s.today, closedInto: "r-pres" }] }
    expect(whyRefused(closed, { type: "saveRoles", roles: [...s.roles, { ...newRole("Old", "r-pres"), id: "r-old" }] })?.message).toMatch(/closed role stays closed/)
  })
})

describe("saveDirectory", () => {
  it("S5: one officer's bad stored email does not block saving another officer's contact fields", () => {
    const s = base(), broken = { ...s, people: s.people.map(p => p.id === "maya" ? { ...p, email: "maya@not-an-address" } : p) }
    const next = saveDirectory(broken, [{ id: "sam", phone: "480-555-0123" }])
    expect(next.people.find(p => p.id === "sam")?.phone).toBe("480-555-0123")
    expect(next.people.find(p => p.id === "maya")?.email).toBe("maya@not-an-address")
  })
  it("S5: a problem names the person and the field", () => {
    const s = base()
    expect(directoryProblem(s, [{ id: "maya", email: "maya@gmail" }])).toEqual({ personId: "maya", field: "email", message: "Maya Chen: enter a valid email address." })
    expect(directoryProblem(s, [{ id: "sam", phone: "480-123" }])).toMatchObject({ personId: "sam", field: "phone" })
    expect(directoryProblem(s, [{ id: "sam", asuId: "1234" }])).toMatchObject({ personId: "sam", field: "asuId" })
    expect(directoryProblem(s, [{ id: "sam", name: "Maya Chen" }])).toMatchObject({ personId: "sam", field: "name", message: expect.stringMatching(/^Maya Chen: another person/) })
    expect(whyRefused(s, { type: "saveDirectory", entries: [{ id: "maya", email: "maya@gmail" }] })).toEqual({ reason: "invalid", message: "Maya Chen: enter a valid email address." })
    expect(saveDirectory(s, [{ id: "ghost", name: "Nobody" }])).toBe(s)
  })
  it("accepts real contact details now that the research phase is over (2026-12-01)", () => {
    const s = base()
    expect(directoryProblem(s, [{ id: "maya", email: "maya.chen@asu.edu", phone: "(480) 123-4567", asuId: "1234567890" }])).toBeNull()
    const next = saveDirectory(s, [{ id: "maya", email: "maya.chen@asu.edu", phone: "(480) 123-4567", asuId: "1234567890" }])
    expect(next.people.find(p => p.id === "maya")).toMatchObject({ email: "maya.chen@asu.edu", phone: "(480) 123-4567", asuId: "1234567890" })
    expect(directoryProblem(s, [{ id: "sam", phone: "+44 20 7946 0958" }])).toBeNull()
  })
  it("changes only name, email, phone and ASU ID", () => {
    const s = base()
    const next = saveDirectory(s, [{ id: "maya", name: " Maya C. ", email: "maya.c@example.org", asuId: "9999000099", personalBufferDays: 5, roleId: "r-pres" } as never])
    const maya = next.people.find(p => p.id === "maya")!, before = s.people.find(p => p.id === "maya")!
    expect(maya).toEqual({ ...before, name: "Maya C.", email: "maya.c@example.org", asuId: "9999000099" })
    expect(next.roles).toBe(s.roles); expect(next.org).toBe(s.org)
    expect(whyRefused(asMaya(s), { type: "saveDirectory", entries: [{ id: "maya", phone: "" }] })?.reason).toBe("denied")
  })
})

describe("saveClubRules", () => {
  it("changes only the rules and replans club deadlines; withdrawn fields stay as stored", () => {
    const s = base()
    const next = saveClubRules(s, { clubBufferBusinessDays: 5, sendMode: "auto", quietHours: { from: "01:00", to: "02:00" }, matchingMode: "legacy" } as never)
    expect(next.org.settings).toEqual({ ...s.org.settings, clubBufferBusinessDays: 5 })
    expect(next.nodes.find(n => n.id === "e-night:usg")?.officialDeadline).toBe("2026-11-04")
    expect(next.nodes.find(n => n.id === "e-night:usg")?.clubDeadline).not.toBe(s.nodes.find(n => n.id === "e-night:usg")?.clubDeadline)
    expect(next.org.name).toBe(s.org.name); expect(next.roles).toBe(s.roles)
  })
  it("merges follow-up days field by field and keeps the hidden reminder days", () => {
    const s = base()
    expect(mergeRules(s.org.settings, { silenceProtocol: { retroDay: 12 } }).silenceProtocol).toEqual({ ...s.org.settings.silenceProtocol, retroDay: 12 })
  })
  it("checks the private check day against the hidden reminder days only without the reminder runtime", () => {
    const s = base(), rules = { silenceProtocol: { presidentDay: 4 } }
    expect(whyRefused(s, { type: "saveClubRules", rules })?.reason).toBe("invalid")
    const current = reducer(s, { type: "upgradeReminderPlan" })
    expect(current.reminderRuntime).toBeDefined()
    expect(whyRefused(current, { type: "saveClubRules", rules })).toBeNull()
    expect(saveClubRules(current, rules).org.settings.silenceProtocol).toEqual({ ...s.org.settings.silenceProtocol, presidentDay: 4 })
    expect(validateDefaults(mergeRules(current.org.settings, rules), current)).toBeNull()
  })
  it("refuses values outside the shared ranges and choices", () => {
    const s = base()
    for (const rules of [{ clubBufferBusinessDays: 11 }, { maxRemindersPerTask: 4 }, { taskDueDays: 1 }, { taskDueDays: 22 }, { reminderMode: "loud" }, { reminderMode: "review_then_self" }, { eventCreators: "anyone" }] as const)
      expect(whyRefused(s, { type: "saveClubRules", rules: rules as never })?.reason, JSON.stringify(rules)).toBe("invalid")
  })
  // Settings redesign (DECISIONS §1.1, §5): who can create events is a right in the permissions map, changed by the president only.
  it("no longer saves who can create events, nor the permissions map, as club rules", () => {
    const s = base()
    for (const rules of [{ eventCreators: "chosen", eventCreatorRoleIds: ["r-fin"] }, { eventCreatorIds: ["maya"] }, { permissions: { "events.create": "everyone" } }]) {
      expect(whyRefused(s, { type: "saveClubRules", rules: rules as never })).toEqual({ reason: "invalid", message: "Who can create events is set in Permissions." })
      expect(saveClubRules(s, rules as never)).toBe(s)
    }
    expect(whyRefused(asMaya(s), { type: "saveClubRules", rules: { taskDueDays: 7 } })).toEqual({ reason: "denied", message: LEADS_ONLY_MESSAGE })
  })
})

describe("saveAvailability", () => {
  it("S3: a preferences autosave with an older copy no longer wipes Calendar sync's busy times", () => {
    const s = base(), stale = profilePatch(s.people.find(p => p.id === "alex")!)
    const synced = saveAvailability(s, "alex", { "2026-10-26:4": false, "2026-10-26:5": false })
    const afterAutosave = saveProfile(synced, "alex", { ...stale, remindAt: "evening" })
    const alex = afterAutosave.people.find(p => p.id === "alex")!
    expect(alex.remindAt).toBe("evening")
    expect(alex.availabilityOverrides).toEqual({ "2026-10-26:4": false, "2026-10-26:5": false })
    // A patch that still carries the field (an old caller) cannot write it either.
    const legacy = saveProfile(synced, "alex", { ...stale, availabilityOverrides: {} } as never)
    expect(legacy.people.find(p => p.id === "alex")!.availabilityOverrides).toEqual({ "2026-10-26:4": false, "2026-10-26:5": false })
  })
  it("changes only the viewer's own one-off times and checks their format", () => {
    const s = base()
    const next = saveAvailability(s, "alex", { "2026-10-26:4": true })
    expect(next.people.find(p => p.id === "alex")).toEqual({ ...s.people.find(p => p.id === "alex")!, availabilityOverrides: { "2026-10-26:4": true } })
    expect(next.people.filter(p => p.id !== "alex")).toEqual(s.people.filter(p => p.id !== "alex"))
    expect(whyRefused(s, { type: "saveAvailability", personId: "maya", overrides: {} })?.reason).toBe("denied")
    expect(whyRefused(s, { type: "saveAvailability", personId: "alex", overrides: { tuesday: true } })?.reason).toBe("invalid")
    expect(reducer(s, { type: "saveAvailability", personId: "alex", overrides: { "2026-10-26:4": true } }).people).toEqual(next.people)
  })
})

describe("whyRefused for preferences", () => {
  it("says why a profile save is refused, as saveProfile does", () => {
    const s = base(), p = profilePatch(s.people.find(x => x.id === "maya")!)
    expect(whyRefused(s, { type: "saveProfile", personId: "maya", patch: p })?.reason).toBe("denied")
    expect(whyRefused(s, { type: "saveProfile", personId: "maya", patch: p, invite: s.org.inviteCode })).toBeNull()
    expect(whyRefused(asMaya(s), { type: "saveProfile", personId: "maya", patch: { ...p, name: "Alex Rivera" } })).toEqual({ reason: "invalid", message: "Another person already has this name. Choose a different one." })
  })
})

describe("one home for defaults", () => {
  it("the seed, the engine and the reminder code read the same numbers", () => {
    const s = base()
    expect(s.org.settings).toMatchObject({ ...DEFAULT_ORG_SETTINGS })
    expect(s.org.settings.silenceProtocol).not.toBe(DEFAULT_ORG_SETTINGS.silenceProtocol)
    expect(POLICY_WEEKLY).toBe(PERSON_WEEKLY_EMAIL_LIMIT)
    expect(reminderCap({ maxRemindersPerTask: 9 })).toBe(3)
    expect(TASK_DUE_CHOICES).toEqual([3, 5, 7])
  })
  it("task length: the engine accepts exactly the choices Settings offers", () => {
    const s = base(), on = (taskDue?: number) => taskDueDays({ ...s, org: { ...s.org, settings: { ...s.org.settings, taskDueDays: taskDue } } })
    expect(on(7)).toBe(7); expect(on(undefined)).toBe(DEFAULT_TASK_DUE_DAYS)
    // The reminder timeline's start handle (DECISIONS §7b) offers 2 to 21 days; anything else falls back to the default.
    expect(on(10)).toBe(10); expect(on(21)).toBe(21)
    expect(on(1)).toBe(DEFAULT_TASK_DUE_DAYS); expect(on(22)).toBe(DEFAULT_TASK_DUE_DAYS)
  })
  it("days early: a new club starts with the default, with all setup presets inside the allowed range", () => {
    const s = base(), withBuffer = (n: number) => ({ ...s, org: { ...s.org, settings: { ...s.org.settings, clubBufferBusinessDays: n } } })
    expect(freshDraft(withBuffer(4)).buffer).toBe(DEFAULT_CLUB_BUFFER_DAYS)
    expect(freshDraft(withBuffer(0)).buffer).toBe(DEFAULT_CLUB_BUFFER_DAYS)
    expect(freshDraft(withBuffer(12)).buffer).toBe(DEFAULT_CLUB_BUFFER_DAYS)
    expect(CLUB_BUFFER_PRESETS.every(n => n >= CLUB_BUFFER_RANGE.min && n <= CLUB_BUFFER_RANGE.max)).toBe(true)
  })
  it("a missing reminder mode means the lead sends; it is never filled in", () => {
    const { reminderMode: _gone, ...rest } = base().org.settings, settings: OrgSettings = rest; void _gone
    expect(effectiveReminderMode(settings)).toBe(MISSING_REMINDER_MODE_MEANS)
    expect(withSettingsDefaults(settings).reminderMode).toBeUndefined()
  })
  it("fills missing rules once on load, keeps present ones, and does not change the schema version", () => {
    const s = base(), { taskDueDays: _t, eventCreators: _e, maxRemindersPerTask: _m, ...settings } = s.org.settings; void _t; void _e; void _m
    const old = { ...s, org: { ...s.org, settings: { ...settings, clubBufferBusinessDays: 4, silenceProtocol: { nudgeDays: [3, 5], presidentDay: 6 } } } }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(old))
    const loaded = loadState()
    expect(loaded.schemaVersion).toBe(s.schemaVersion)
    expect(loaded.org.settings).toMatchObject({ clubBufferBusinessDays: 4, maxRemindersPerTask: 3, taskDueDays: DEFAULT_TASK_DUE_DAYS, eventCreators: DEFAULT_EVENT_CREATORS, silenceProtocol: { nudgeDays: [3, 5], presidentDay: 6, reassignDay: 8, retroDay: 10 } })
    expect(withOrgSettingsDefaults(s)).toBe(s)
  })
})

describe("preferred channel", () => {
  it("puts the chosen channel first and keeps the others", () => {
    expect(withPreferredChannel(["email", "whatsapp"], "sms")).toEqual(["sms", "email", "whatsapp"])
    expect(withPreferredChannel(["email", "whatsapp"], "whatsapp")).toEqual(["whatsapp", "email"])
    expect(withPreferredChannel(undefined, "email")).toEqual(["email"])
  })
})

describe("calendar link key", () => {
  it("lives under the platypus. prefix and moves an old key once", () => {
    expect(linkKey("alex").startsWith("platypus.")).toBe(true)
    localStorage.setItem(oldLinkKey("alex"), "https://calendar.google.com/calendar/ical/fictional/private-x/basic.ics")
    expect(readCalendarLink("alex")).toMatch(/private-x/)
    expect(localStorage.getItem(oldLinkKey("alex"))).toBeNull()
    expect(localStorage.getItem(linkKey("alex"))).toMatch(/private-x/)
    expect(saveCalendarLink("alex", "")).toBe(true)
    expect(readCalendarLink("alex")).toBe("")
  })
})

describe("study export names", () => {
  it("maps the part saves to the names earlier exports used and keeps the entry's own name", () => {
    const s = base()
    const entry = (seq: number, type: string): LogEntry => ({ seq, at: 1_000 + seq, actor: "alex", type, payload: {}, applied: true })
    const log = ["saveClubProfile", "saveRoles", "saveDirectory", "saveClubRules", "savePermissions", "saveAvailability", "saveProfile", "updateNode", "saveCalendarLink"].map((t, i) => entry(i + 1, t))
    const out = buildExport(s, log, 5_000, { attempts: [] }, { sessions: [], seqCleared: 0 })
    expect(out.interactionLog.entries.map(e => [e.type, (e as { actionName?: string }).actionName])).toEqual([
      ["saveClubSettings", "saveClubProfile"], ["saveClubSettings", "saveRoles"], ["saveClubSettings", "saveDirectory"], ["saveClubSettings", "saveClubRules"],
      ["saveClubSettings", "savePermissions"], ["saveProfile", "saveAvailability"], ["saveProfile", undefined], ["updateNode", undefined],
      ["saveProfile", "saveCalendarLink"],
    ])
    expect(out.timeline.filter(r => r.source === "log").map(r => r.type).slice(0, 5)).toEqual(Array(5).fill("saveClubSettings"))
    expect(Object.keys(STUDY_ACTION_NAMES)).toHaveLength(7)
  })
})

describe("saveRoles and the role function (②B, wired at integration)", () => {
  it("refuses a second president and keeps the saved roles", () => {
    const s = base()
    const other = s.roles.find(r => r.fn !== "president")!
    const roles = s.roles.map(r => r.id === other.id ? { ...r, fn: "president" as const } : r)
    expect(whyRefused(s, { type: "saveRoles", roles })).toMatchObject({ reason: "invalid" })
    expect(saveRoles(s, roles).roles).toEqual(s.roles)
  })
  it("lets the president move a role into finance, but not a lead who is not the president", () => {
    const s = base()
    const marketing = s.roles.find(r => r.fn === "marketing")!
    const roles = s.roles.map(r => r.id === marketing.id ? { ...r, fn: "finance" as const } : r)
    expect(whyRefused(s, { type: "saveRoles", roles })).toBeNull()
    expect(saveRoles(s, roles).roles.find(r => r.id === marketing.id)?.fn).toBe("finance")
    // Make the marketing officer a vice president first, then let them try the same move.
    const vp = { ...s, roles: s.roles.map(r => r.id === marketing.id ? { ...r, fn: "vice_president" as const } : r), viewerId: marketing.holderId! }
    const programs = vp.roles.find(r => r.fn === "programs")!
    const moved = vp.roles.map(r => r.id === programs.id ? { ...r, fn: "finance" as const } : r)
    expect(whyRefused(vp, { type: "saveRoles", roles: moved })).toMatchObject({ reason: "invalid" })
  })
})


describe("About Me shares the officer directory", () => {
  it("applies contact and preference deltas against the latest saved person", () => {
    const initial = base()
    const directory = applyForPerson(initial, "alex", [{ type: "saveDirectory", entries: [{ id: "maya", phone: "480-555-0107" }] }])
    expect(directory.refused).toEqual([])
    const own = { type: "saveProfile" as const, personId: "maya", fieldsOnly: true as const, patch: { email: "maya.fictional@example.org" } }
    const merged = applyForPerson(directory.state, "maya", [own])
    expect(merged.refused).toEqual([])
    expect(merged.state.people.find(p => p.id === "maya")).toMatchObject({ phone: "480-555-0107", email: "maya.fictional@example.org" })
    expect(applyForPerson(initial, "sam", [own]).refused).toEqual([0])
  })
})
