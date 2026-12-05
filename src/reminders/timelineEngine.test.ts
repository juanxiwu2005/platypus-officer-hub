import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { webcrypto } from "node:crypto"
import { seedDemo } from "../data/seed"
import { loadStateWithNotice, reducer, STORAGE_KEY } from "../data/store"
import type { DemoState, OrgSettings } from "../data/types"
import { DEFAULT_REMINDER_TIMELINE, effectiveReminderMode } from "../data/settingsDefaults"
import { deadlineFollowupStages, runFollowupDay } from "../engine/followup"
import { applySchedule } from "../engine/schedule"
import { addDays } from "../lib/dates"
import { applyForPerson } from "../server/core"
import type { ReminderInput, ReminderStagePlan, ReminderTaskFacts } from "./contracts"
import { confirmReminderDelivery, createReminderRuntime, planReminders } from "./engine"
import { buildReminderFacts, buildReminderInput, reminderPeople, reminderSenderName } from "./facts"
import { buildReminderMail } from "./mail"
import { makeTaskAccessGrant, taskAccessUrl } from "./taskAccess"

/*
 * The reminder timeline in the engine and the silence protocol (Settings redesign, DECISIONS §1.3, §7, §11.1, §11.12, §11.13),
 * the migrations of saved data (§7a, §7b), and the reminders right in the reducer (wave 1 follow-up). Fictional data, fixed dates.
 */
beforeEach(() => { localStorage.clear(); vi.stubGlobal("crypto", webcrypto) })
afterEach(() => { vi.unstubAllGlobals(); localStorage.clear() })

const DUE = "2027-01-26"
const task = (patch: Partial<ReminderTaskFacts> = {}): ReminderTaskFacts => {
  const t: ReminderTaskFacts = { nodeId: "room", eventId: "speaker", eventName: "Spring Speaker Night", eventDate: "2027-02-10", title: "Submit the room request",
    requirement: "Submit the room request.", importance: "The event needs a room.", ownerId: "maya", ownerVersion: 0, status: "accepted", due: DUE,
    startOn: "2027-01-25", waitingOn: null, waitingOnPersonId: null, actionLink: null, source: "Fictional test fixture", planKey: "", ...patch }
  t.planKey = JSON.stringify([t.nodeId, t.ownerId, t.ownerVersion, t.due, t.startOn])
  return t
}
const STAGES: ReminderStagePlan = { startDays: 5, nudgeDays: 3, overdueDays: 3, on: { start: true, nudge: true, club: true, over: true } }
const input = (today: string, patch: Partial<ReminderInput> = {}): ReminderInput => ({ today, mode: "review_then_auto", maxPerTask: 3, stages: STAGES,
  people: [{ id: "maya", name: "Maya", email: "maya@example.org", active: true, lead: false, channel: "email" }],
  tasks: [task()], runtime: createReminderRuntime("2027-01-01"), ...patch })
const schedule = (i: ReminderInput) => { const p = planReminders(i); return [...p.ready, ...p.upcoming].map(c => [c.reason, c.scheduledOn]) }
const send = (i: ReminderInput) => ({ ...i, runtime: confirmReminderDelivery(i, planReminders(i).ready[0].id, "platypus") })

describe("the engine follows the club's reminder timeline (DECISIONS §7b)", () => {
  it("the worked example: start 5 days, due on the club deadline, overdue 3 days after", () => {
    expect(schedule(input("2027-01-01"))).toEqual([["start", "2027-01-21"], ["due", DUE], ["overdue", "2027-01-29"]])
  })
  it("an event step with a longer window keeps its earlier planned start; a task made by hand keeps its own start (§11.12)", () => {
    expect(schedule(input("2027-01-01", { tasks: [task({ startOn: "2027-01-11" })] }))[0]).toEqual(["start", "2027-01-11"])
    expect(schedule(input("2027-01-01", { tasks: [task({ eventId: null, eventName: null, eventDate: null })] }))[0]).toEqual(["start", "2027-01-25"])
  })
  it("the start reminder moves with the task length, and Overdue is a setting (it was fixed at three days)", () => {
    expect(schedule(input("2027-01-01", { stages: { ...STAGES, startDays: 7, overdueDays: 6 } }))).toEqual([["start", "2027-01-19"], ["due", DUE], ["overdue", "2027-02-01"]])
  })
  it("a stage that is switched off is not planned", () => {
    expect(schedule(input("2027-01-01", { stages: { ...STAGES, on: { start: false, nudge: true, club: false, over: true } } }))).toEqual([["overdue", "2027-01-29"]])
    expect(schedule(input("2027-01-01", { stages: { ...STAGES, on: { start: true, nudge: true, club: true, over: false } } })).map(r => r[0])).toEqual(["start", "due"])
  })
  it("the nudge goes out nudgeDays before the club deadline only after an unanswered reminder, and never on or after the deadline", () => {
    const sent = send(input("2027-01-21"))
    expect(planReminders({ ...sent, today: "2027-01-22" }).ready).toEqual([])
    expect(planReminders({ ...sent, today: "2027-01-23" }).ready[0]).toMatchObject({ reason: "no_reply", scheduledOn: "2027-01-23" })
    expect(planReminders({ ...sent, today: "2027-01-23", stages: { ...STAGES, on: { ...STAGES.on, nudge: false } } }).ready).toEqual([])
    // A nudge that would land on the club deadline is dropped: the due-day reminder follows instead.
    const late = send(input("2027-01-25", { stages: { ...STAGES, nudgeDays: 1 } }))
    expect(planReminders({ ...late, today: DUE }).ready.map(c => c.reason)).toEqual(["due"])
  })
  it("the app's input carries the saved timeline", () => {
    const s = seedDemo(undefined, "v2")
    const t = { ...DEFAULT_REMINDER_TIMELINE, overdueDays: 5, stages: { ...DEFAULT_REMINDER_TIMELINE.stages, nudge: false } }
    const next = { ...s, org: { ...s.org, settings: { ...s.org.settings, taskDueDays: 9, reminderTimeline: t } } }
    expect(buildReminderInput(next, createReminderRuntime(s.today)).stages).toEqual({ startDays: 9, nudgeDays: 3, overdueDays: 5, on: { start: true, nudge: false, club: true, over: true } })
  })
})

/** One task with a fixed club deadline on Thu Nov 5 2026, owned by Jordan, on the current reminder plan. */
const DEADLINE = "2026-11-05"
function club(timeline: Partial<OrgSettings["reminderTimeline"]> = {}): DemoState {
  const s = seedDemo(undefined, "v2")
  const n = s.nodes.find(n => n.id === "t-room")!
  const settings = { ...s.org.settings, reminderTimeline: { ...DEFAULT_REMINDER_TIMELINE, ...timeline } }
  const scheduled = applySchedule({ ...s, org: { ...s.org, settings }, events: [], funding: [], nodes: [{ ...n, anchor: { kind: "fixed", official: null, club: DEADLINE }, clubDeadlineOverride: null, ownerVersion: 0, dependsOn: [], status: "accepted", lastUpdate: "2026-10-01", waitingOn: null, waitingOnPersonId: null }], nudges: [], protocolLog: [], notifications: [], silenceCases: [], extensionRequests: [] })
  return reducer({ ...scheduled, today: "2026-10-30" }, { type: "upgradeReminderPlan" })
}
/** Run the follow-up day by day from the state's today to `to`. */
const runTo = (s: DemoState, to: string) => { let x = s; for (let d = addDays(s.today, 1); d <= to; d = addDays(d, 1)) x = runFollowupDay(x, d); return x }
const kinds = (s: DemoState) => s.protocolLog.map(e => [e.kind, e.scheduledOn])

describe("check-in and recovery count from the club deadline (DECISIONS §1.3, §11.1, §11.13)", () => {
  it("a quiet owner gets a private check-in 2 days after the deadline, then Suggest a cover with the recovery plan 2 days after Overdue", () => {
    expect(deadlineFollowupStages(club())).toEqual([{ day: 2, kind: "private_check" }, { day: 5, kind: "suggest_owner" }, { day: 5, kind: "recovery" }])
    // The last update was a month ago; nothing happens before the deadline, as counting from the last update once did.
    const before = runTo(club(), "2026-11-06")
    expect(before.silenceCases).toEqual([])
    expect(before.protocolLog).toEqual([])
    const after = runTo(club(), "2026-11-10")
    expect(after.silenceCases).toMatchObject([{ id: `silence:t-room:${DEADLINE}:v0`, startedOn: DEADLINE, closedOn: null }])
    expect(kinds(after)).toEqual([["private_check", "2026-11-07"], ["suggest_owner", "2026-11-10"], ["recovery", "2026-11-10"]])
    expect(after.protocolLog.find(e => e.kind === "suggest_owner")!.suggestedOwnerId).toBeTruthy()
  })
  it("the days follow the timeline, and with Check-in switched off there is no check-in or recovery", () => {
    expect(kinds(runTo(club({ checkDays: 1, overdueDays: 4 }), "2026-11-11"))).toEqual([["private_check", "2026-11-06"], ["suggest_owner", "2026-11-11"], ["recovery", "2026-11-11"]])
    const off = runTo(club({ stages: { ...DEFAULT_REMINDER_TIMELINE.stages, check: false } }), "2026-11-12")
    expect(off.silenceCases).toEqual([])
    expect(off.protocolLog).toEqual([])
  })
  it("an owner who replies on or after the deadline is not chased; a reply before it does not count", () => {
    const onDeadline = reducer({ ...runTo(club(), DEADLINE), viewerId: "jordan" }, { type: "moveTask", nodeId: "t-room", status: "in_progress" })
    expect(runTo({ ...onDeadline, viewerId: "alex" }, "2026-11-12").protocolLog).toEqual([])
    const early = reducer({ ...runTo(club(), "2026-11-02"), viewerId: "jordan" }, { type: "moveTask", nodeId: "t-room", status: "in_progress" })
    expect(kinds(runTo({ ...early, viewerId: "alex" }, "2026-11-07"))).toEqual([["private_check", "2026-11-07"]])
  })
  it("a case opened by the old count (from the last update) is closed and never replays its days", () => {
    const s = club()
    const old = { ...s, silenceCases: [{ id: "silence-old", nodeId: "t-room", ownerId: "jordan", startedOn: "2026-10-01", closedOn: null }] }
    const next = runFollowupDay(old, "2026-10-31")
    expect(next.silenceCases).toEqual([{ id: "silence-old", nodeId: "t-room", ownerId: "jordan", startedOn: "2026-10-01", closedOn: "2026-10-31" }])
    expect(next.protocolLog).toEqual([])
  })
})

/** Saved data from before the redesign: the withdrawn manual mode, a reminder limit of 1 and no timeline. */
function oldSave(): DemoState {
  const s = seedDemo(undefined, "v2")
  const { reminderTimeline: _none, ...settings } = s.org.settings; void _none
  return { ...s, org: { ...s.org, settings: { ...settings, reminderMode: "review_then_self" as never, maxRemindersPerTask: 1 } } }
}
const MIGRATED = { nudgeDays: 3, checkDays: 2, overdueDays: 3, stages: { start: true, nudge: false, club: false, check: true, over: false } }

describe("old saved data loads (DECISIONS §7a, §7b)", () => {
  it("on the browser load path", () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(oldSave()))
    const loaded = loadStateWithNotice().state
    expect(loaded.org.settings).toMatchObject({ reminderMode: "review_then_auto", maxRemindersPerTask: 1, reminderTimeline: MIGRATED })
  })
  it("on import and on reset", () => {
    const imported = reducer(seedDemo(undefined, "v2"), { type: "replace", state: oldSave() })
    expect(imported.org.settings).toMatchObject({ reminderMode: "review_then_auto", maxRemindersPerTask: 1, reminderTimeline: MIGRATED })
    expect(reducer(oldSave(), { type: "reset" }).org.settings).toMatchObject({ reminderTimeline: DEFAULT_REMINDER_TIMELINE })
  })
  it("on the server, before its first action", () => {
    const served = applyForPerson(oldSave(), "alex", [{ type: "saveClubRules", rules: { taskDueDays: 7 } }])
    expect(served.refused).toEqual([])
    expect(served.state.org.settings).toMatchObject({ reminderMode: "review_then_auto", taskDueDays: 7, maxRemindersPerTask: 1, reminderTimeline: MIGRATED })
  })
  it("a club with no saved mode keeps none stored and reads as review", () => {
    const s = oldSave(), { reminderMode: _gone, ...settings } = s.org.settings; void _gone
    const loaded = reducer(seedDemo(undefined, "v2"), { type: "replace", state: { ...s, org: { ...s.org, settings } } })
    expect(loaded.org.settings.reminderMode).toBeUndefined()
    expect(effectiveReminderMode(loaded.org.settings)).toBe("review_then_auto")
  })
  it("a timeline save keeps the reminder limit in step with the switches; a limit saved alone sets the switches", () => {
    const s = reducer(seedDemo(undefined, "v2"), { type: "reset" })
    const off = reducer(s, { type: "saveClubRules", rules: { reminderTimeline: { ...DEFAULT_REMINDER_TIMELINE, stages: { ...DEFAULT_REMINDER_TIMELINE.stages, nudge: false, over: false } } } })
    expect(off.org.settings.maxRemindersPerTask).toBe(2)
    const limited = reducer(s, { type: "saveClubRules", rules: { maxRemindersPerTask: 1 } })
    expect(limited.org.settings.reminderTimeline!.stages).toEqual({ start: true, nudge: false, club: false, check: true, over: false })
  })
  it("refuses a timeline whose stages cross", () => {
    const s = reducer(seedDemo(undefined, "v2"), { type: "reset" })
    for (const t of [{ nudgeDays: 5 }, { checkDays: 3 }, { overdueDays: 15 }]) {
      const next = reducer(s, { type: "saveClubRules", rules: { reminderTimeline: { ...DEFAULT_REMINDER_TIMELINE, ...t } } })
      expect(next, JSON.stringify(t)).toBe(s)
    }
  })
})

describe("sending reminders and the temporary owner use the reminders right, in the reducer (wave 1 follow-up)", () => {
  const ready = (s: DemoState) => planReminders(buildReminderInput(s, s.reminderRuntime!)).ready[0]
  const granted = (s: DemoState): DemoState => ({ ...s, org: { ...s.org, settings: { ...s.org.settings, permissions: { ...s.org.settings.permissions, "reminders.edit": ["r-fin"] } } } })
  it("a treasurer with the right records a reminder; without it, the same action changes nothing", async () => {
    const base = reducer(seedDemo(undefined, "v2"), { type: "upgradeReminderPlan" }), candidate = ready(base)
    const grant = await makeTaskAccessGrant(base, candidate.nodeId, candidate.waitingRequestId)
    const s = reducer(base, { type: "issueTaskAccessGrant", grant })
    const withRight = granted({ ...s, viewerId: "maya" })
    const recipient = reminderPeople(s).find(p => p.id === candidate.recipientId)!, facts = buildReminderFacts(s, candidate.nodeId)!
    const mail = buildReminderMail({ today: s.today, facts, candidate, recipient, taskUrl: taskAccessUrl("https://demo.example.org", grant),
      requesterName: s.people.find(p => p.id === facts.ownerId)?.name, senderName: reminderSenderName(withRight, "platypus") })
    const action = { type: "confirmPlannedReminder", candidateId: candidate.id, via: "platypus", message: { ...mail, channel: "email", preparedOn: s.today, accessId: grant.id } } as const
    expect(reducer({ ...s, viewerId: "maya" }, action).reminderRuntime!.deliveries).toEqual(s.reminderRuntime!.deliveries)
    expect(reducer(withRight, action).reminderRuntime!.deliveries.length).toBe(s.reminderRuntime!.deliveries.length + 1)
    // A manual send is refused even with the right (DECISIONS §7a).
    expect(reducer(withRight, { ...action, via: "manual" }).reminderRuntime!.deliveries).toEqual(s.reminderRuntime!.deliveries)
  })
  it("the suggested cover is approved with the reminders right, not by being a lead", () => {
    const quiet = runTo(club(), "2026-11-10")
    const entry = quiet.protocolLog.find(e => e.kind === "suggest_owner")!
    const action = { type: "temporaryOwner", entryId: entry.id } as const
    expect(reducer({ ...quiet, viewerId: "maya" }, action)).toEqual({ ...quiet, viewerId: "maya" })
    const moved = reducer(granted({ ...quiet, viewerId: "maya" }), action)
    expect(moved.nodes.find(n => n.id === "t-room")!.ownerId).toBe(entry.suggestedOwnerId)
    expect(moved.silenceCases.find(c => c.id === entry.caseId)!.temporaryOwnerId).toBe(entry.suggestedOwnerId)
  })
})
