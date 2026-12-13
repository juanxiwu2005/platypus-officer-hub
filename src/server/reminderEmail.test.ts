// @vitest-environment node
import { describe, expect, it, vi } from "vitest"
import { reducer } from "../data/store"
import { seedDemo } from "../data/seed"
import type { DemoState, Person, ReminderMode } from "../data/types"
import { checkReminderAddress, localMinutes, recordedEmails, sendTimeReached } from "../reminders/dailyEmail"
import { planReminderDigests, recordReminderDigests, prepareReminderDigest } from "../reminders/digest"
import { isReminderRuntime } from "../reminders/runtime"
import { reminderClubPass, reminderIntentKey, type ReminderIntent, type ReminderOutboxRow } from "./dailyReminders"
import { reminderEmailConfig, runReminderEmail, testClubsOnly, type ReminderClubRow, type ReminderLease, type ReminderMailConfig, type ReminderMailDb } from "../../netlify/lib/reminderEmail.mts"

/* Fictional club, people and addresses. America/Phoenix is UTC-7 all year, so 15:00Z is 8:00 in the club. */
const TODAY = "2026-12-07"
const at = (hour: number, minute = 0, day = 7) => Date.UTC(2026, 11, day, hour + 7, minute)
const ZONE = "America/Phoenix"
const ORIGIN = "https://club.fictional-platypus.org"
const MAYA = "maya@ridgeline-club.org", JORDAN = "jordan@ridgeline-club.org"

function club(mode: ReminderMode = "auto_email", people: Partial<Record<string, Partial<Person>>> = {}): DemoState {
  const demo = seedDemo(TODAY, "v2")
  const room = demo.nodes.find(n => n.id === "t-room")!
  const task = (id: string, title: string, ownerId: string) => ({ ...room, id, title, ownerId, eventId: null, status: "accepted" as const, dependsOn: [],
    clubDeadline: "2026-12-10", latestStart: TODAY, createdOn: "2026-12-01", ownerVersion: 0 })
  const defaults: Record<string, Partial<Person>> = { maya: { email: MAYA, remindAt: "morning" }, jordan: { email: JORDAN, remindAt: "evening" } }
  return reducer({
    ...demo, today: TODAY, viewerId: "alex",
    org: { ...demo.org, settings: { ...demo.org.settings, reminderMode: mode } },
    people: demo.people.map(p => ({ ...p, ...defaults[p.id], ...people[p.id] })),
    nodes: [task("t1", "Book the room", "maya"), task("t2", "Order the snacks", "maya"), task("t3", "Print the flyers", "jordan")],
    events: [], nudges: [], protocolLog: [], silenceCases: [],
  }, { type: "upgradeReminderPlan" })
}

const pass = (state: DemoState, now: number, outbox: ReminderOutboxRow[] = [], extra: { isTest?: boolean; allowlist?: string[] } = {}) =>
  reminderClubPass({ state, timeZone: ZONE, isTest: extra.isTest ?? false, ...(extra.allowlist ? { allowlist: extra.allowlist } : {}), origin: ORIGIN, now, outbox })
const rowsFor = (intents: ReminderIntent[]): ReminderOutboxRow[] => intents.map(i => ({ intent_key: i.intentKey, status: i.status, last_error: null, email_key: i.payload.emailKey }))
const deliveriesOf = (state: DemoState) => isReminderRuntime(state.reminderRuntime) ? state.reminderRuntime.deliveries : []

/** A lead approves today's email for `recipientId` (Send, "I review, then Platypus sends"), as the app does. */
async function approve(state: DemoState, recipientId: string): Promise<DemoState> {
  let current = state
  const store = { getState: () => current, tryDispatch: (action: Parameters<typeof reducer>[1]) => { const next = reducer(current, action); if (next === current) return false; current = next; return true } }
  const group = planReminderDigests(current).groups.find(g => g.recipientId === recipientId)!
  const prepared = await prepareReminderDigest(store, group.id, ORIGIN, "platypus")
  if ("error" in prepared) throw Error(prepared.error)
  expect(recordReminderDigests(store, [prepared], "platypus").recordedGroupIds).toEqual([group.id])
  return current
}

describe("the real-address rule", () => {
  it("sends only to a valid roster address outside the domains reserved for testing", () => {
    expect(checkReminderAddress(" Maya@Ridgeline-Club.org ")).toEqual({ ok: true, address: MAYA })
    expect(checkReminderAddress("sam.okafor+club@mail.fictional-school.edu")).toEqual({ ok: true, address: "sam.okafor+club@mail.fictional-school.edu" })
    for (const empty of ["", "   ", null, undefined, "maya", "maya@", "@ridgeline-club.org", "maya@ridgeline", "ma ya@ridgeline-club.org", "maya@-club.org", "maya..chen@ridgeline-club.org"]) {
      expect(checkReminderAddress(empty)).toEqual({ ok: false, reason: "no_address" })
    }
    for (const test of ["alex.rivera@example.org", "a@example.com", "a@example.net", "a@mail.example.org", "a@club.example", "a@club.test",
      "a@club.invalid", "a@club.localhost", "a@localhost", "a@EXAMPLE.ORG"]) {
      expect(checkReminderAddress(test)).toEqual({ ok: false, reason: "test_address" })
    }
    // Look-alikes of the reserved names are real domains.
    expect(checkReminderAddress("a@example.org.ridgeline-club.org").ok).toBe(true)
    expect(checkReminderAddress("a@myexample.com").ok).toBe(true)
  })

  it("records a test address as not sent and makes no outbox intent", async () => {
    const result = await pass(club("auto_email", { maya: { email: "maya.chen@example.org" } }), at(8, 30))
    const maya = recordedEmails(result.state).find(e => e.recipientId === "maya")!
    expect(maya).toMatchObject({ outcome: "not_sent", notSentReason: "test_address" })
    expect(result.intents).toEqual([])
  })

  it("records a roster address removed after approval as not sent with no address", async () => {
    const approved = await approve(club("review_then_auto"), "maya")
    const cleared = { ...approved, people: approved.people.map(p => p.id === "maya" ? { ...p, email: "" } : p) }
    const result = await pass(cleared, at(9))
    expect(recordedEmails(result.state)[0]).toMatchObject({ recipientId: "maya", outcome: "not_sent", notSentReason: "no_address" })
    expect(result.intents).toEqual([])
  })
})

describe("morning and evening send times", () => {
  it("reads the club's local time and falls back to Arizona for an unknown zone", () => {
    expect(localMinutes(ZONE, at(8))).toBe(480)
    expect(localMinutes("Not/AZone", at(18, 5))).toBe(18 * 60 + 5)
    expect(localMinutes("America/New_York", at(8))).toBe(10 * 60)
    expect(sendTimeReached({}, 479)).toBe(false)
    expect(sendTimeReached({ remindAt: "morning" }, 480)).toBe(true)
    expect(sendTimeReached({ remindAt: "evening" }, 17 * 60 + 59)).toBe(false)
    expect(sendTimeReached({ remindAt: "evening" }, 18 * 60)).toBe(true)
  })

  it("records nobody before 8:00, the morning person at 8:00 and the evening person at 18:00", async () => {
    const early = await pass(club(), at(7, 45))
    expect(deliveriesOf(early.state)).toEqual([])
    expect(early.intents).toEqual([])

    const morning = await pass(early.state, at(8, 5))
    expect(morning.intents.map(i => i.recipientId)).toEqual(["maya"])
    expect(new Set(deliveriesOf(morning.state).map(d => d.recipientId))).toEqual(new Set(["maya"]))
    expect(deliveriesOf(morning.state).every(d => d.via === "automatic" && d.outcome === "queued")).toBe(true)

    const evening = await pass(morning.state, at(18, 0), rowsFor(morning.intents))
    expect(evening.intents.map(i => i.recipientId)).toEqual(["jordan"])
    expect(evening.intents[0]).toMatchObject({ intentKey: reminderIntentKey(TODAY, "jordan"), status: "pending", payload: { to: JORDAN, sentOn: TODAY } })
  })

  it("sends an approved email at the person's time, or on the next run when that time has passed", async () => {
    const approved = await approve(await approve(club("review_then_auto"), "maya"), "jordan")
    const before = await pass(approved, at(7, 30))
    expect(before.intents).toEqual([])
    expect(before.state).toBe(approved)
    const noon = await pass(approved, at(12))
    expect(noon.intents.map(i => i.recipientId)).toEqual(["maya"])
    const evening = await pass(noon.state, at(18, 10), rowsFor(noon.intents))
    expect(evening.intents.map(i => i.recipientId)).toEqual(["jordan"])
  })

  it("never sends an email left from an earlier club day", async () => {
    const approved = await approve(club("review_then_auto"), "maya")
    const tomorrow = await pass(approved, at(9, 0, 8))
    expect(tomorrow.state.today).toBe("2026-12-08")
    expect(recordedEmails(tomorrow.state).find(e => e.sentOn === TODAY)).toMatchObject({ outcome: "not_sent", notSentReason: "expired" })
    expect(tomorrow.intents.filter(i => i.payload.sentOn === TODAY)).toEqual([])
  })
})

describe("what goes into the email", () => {
  it("lists exactly the engine's ready tasks for that person, once each, each with its own task link", async () => {
    const state = club()
    const group = planReminderDigests(state).groups.find(g => g.recipientId === "maya")!
    const ready = group.candidates.map(c => c.nodeId)
    expect(ready.sort()).toEqual(["t1", "t2"])
    const result = await pass(state, at(8, 30))
    const intent = result.intents.find(i => i.recipientId === "maya")!
    const digest = (isReminderRuntime(result.state.reminderRuntime) ? result.state.reminderRuntime.digests ?? [] : []).find(d => d.recipientId === "maya")!
    expect([...digest.nodeIds].sort()).toEqual(ready)
    expect(new Set(digest.nodeIds).size).toBe(digest.nodeIds.length)
    const links = intent.payload.text.match(/^Open task: (\S+)$/gm) ?? []
    expect(links).toHaveLength(2)
    for (const [index, nodeId] of digest.nodeIds.entries()) {
      expect(digest.taskUrls[index]).toContain(`${ORIGIN}/#`)
      expect(new URLSearchParams(digest.taskUrls[index].split("?")[1]).get("node")).toBe(nodeId)
      expect(new URLSearchParams(digest.taskUrls[index].split("?")[1]).get("access")).toMatch(/\./)
    }
    // Each link is a task-link grant for the recipient's own account.
    const grants = result.state.taskAccessGrants ?? []
    expect(grants.filter(g => g.recipientId === "maya").map(g => g.nodeId).sort()).toEqual(ready)
    expect(intent.payload).toMatchObject({ to: MAYA, subject: digest.subject, text: digest.body, emailKey: digest.id })
    const recorded = (result.state.activity ?? []).filter(a => a.kind === "reminder.recorded")
    expect(recorded.length).toBeGreaterThan(0)
    expect(recorded.every(a => a.actorId === "system:reminders")).toBe(true)
  })
})

describe("idempotency", () => {
  it("makes one intent per club, person and day, and a second email that day is not sent", async () => {
    const first = await pass(club(), at(8, 30))
    expect(first.intents).toHaveLength(1)
    const again = await pass(first.state, at(9, 30), rowsFor(first.intents))
    expect(again.intents).toEqual([])
    expect(again.state).toBe(first.state)
    // An overlapping run from the same stored club builds the same intent key, so the outbox keeps only one.
    const overlap = await pass(club(), at(8, 30))
    expect(overlap.intents.map(i => i.intentKey)).toEqual(first.intents.map(i => i.intentKey))
    // An intent for this person and day made for another email: the newer email is recorded as not sent.
    const other = rowsFor(first.intents).map(row => ({ ...row, email_key: "reminder-digest:999" }))
    const second = await pass(first.state, at(9), other)
    expect(recordedEmails(second.state).find(e => e.recipientId === "maya")).toMatchObject({ outcome: "not_sent", notSentReason: "one_email_a_day" })
  })

  it("writes back the outbox's result once", async () => {
    const first = await pass(club(), at(8, 30))
    const sent = rowsFor(first.intents).map(row => ({ ...row, status: "accepted" }))
    const done = await pass(first.state, at(8, 45), sent)
    expect(recordedEmails(done.state).find(e => e.recipientId === "maya")?.outcome).toBe("sent")
    expect((await pass(done.state, at(9), sent)).state).toBe(done.state)
  })
})

describe("test clubs", () => {
  it("holds every email of a test club when no allowlist is set", async () => {
    const result = await pass(club(), at(8, 30), [], { isTest: true })
    expect(result.intents).toMatchObject([{ status: "held", recipientId: "maya" }])
    expect(recordedEmails(result.state).find(e => e.recipientId === "maya")).toMatchObject({ outcome: "not_sent", notSentReason: "test_club" })
  })

  it("lets a test club send once an allowlist is set, and only to listed addresses", async () => {
    const result = await pass(club(), at(8, 30), [], { isTest: true, allowlist: [MAYA] })
    expect(result.intents).toMatchObject([{ status: "pending", recipientId: "maya" }])
    const other = await pass(club(), at(8, 30), [], { isTest: true, allowlist: [JORDAN] })
    expect(other.intents).toEqual([])
    expect(recordedEmails(other.state).find(e => e.recipientId === "maya")).toMatchObject({ outcome: "not_sent", notSentReason: "not_on_allowlist" })
    // An empty allowlist is still set: nothing goes out.
    expect((await pass(club(), at(8, 30), [], { isTest: true, allowlist: [] })).intents).toEqual([])
  })
})

/* ---- The job end to end, with a fake database and a fake Resend. ---- */
const CLUB = "11111111-2222-4333-8444-555555555555"
const MAIL: ReminderMailConfig = { key: "re_fixture", from: "Platypus <reminders@fictional-platypus.org>", origin: ORIGIN }
interface OutboxEntry { club_id: string; intent_key: string; status: string; payload: ReminderIntent["payload"]; attempts: number; lease_token: string | null; envelope_fingerprint: string | null; last_error: string | null }

/**
 * One shared database, as Preview and production share one: each function honours the job's scope the way the migration does
 * (save, claim and count only clubs whose is_test equals it). `extra` adds more clubs.
 */
function fakeDb(state: DemoState, isTest = false, extra: ReminderClubRow[] = []) {
  const clubs = new Map<string, ReminderClubRow>([[CLUB, { id: CLUB, name: "Ridgeline Club", state, version: 1, timezone: ZONE, is_test: isTest }], ...extra.map(row => [row.id, row] as const)])
  const outbox: OutboxEntry[] = []
  let leases = 0
  const inScope = (id: string, test: boolean) => (clubs.get(id)?.is_test === true) === test
  const db: ReminderMailDb = {
    clubIds: async test => [...clubs.values()].filter(c => (c.is_test === true) === test).map(c => ({ id: c.id, is_test: c.is_test === true })),
    loadClub: async id => { const row = clubs.get(id); return row ? structuredClone(row) : null },
    outbox: async id => outbox.filter(o => o.club_id === id).map(o => ({ intent_key: o.intent_key, status: o.status, last_error: o.last_error, email_key: o.payload.emailKey })),
    save: async (id, from, next, name, intents, test) => {
      const row = clubs.get(id)
      if (!row || row.version !== from || !inScope(id, test)) return false
      if (next) clubs.set(id, { ...row, state: structuredClone(next), name, version: from + 1 })
      for (const i of intents) if (!outbox.some(o => o.club_id === id && o.intent_key === i.intentKey)) {
        outbox.push({ club_id: id, intent_key: i.intentKey, status: i.status, payload: i.payload, attempts: 0, lease_token: null, envelope_fingerprint: null, last_error: null })
      }
      return true
    },
    acceptedSince: async (_since, _limit, test) => outbox.filter(o => o.status === "accepted" && inScope(o.club_id, test)).length,
    claim: async (limit, test) => outbox.filter(o => o.status === "pending" && inScope(o.club_id, test)).slice(0, limit).map(o => {
      o.status = "processing"; o.attempts++; o.lease_token = `lease-${++leases}`
      return { club_id: o.club_id, intent_key: o.intent_key, lease_token: o.lease_token, attempts: o.attempts, envelope_fingerprint: o.envelope_fingerprint, payload: o.payload } satisfies ReminderLease
    }),
    prepare: async (lease, fingerprint) => {
      const o = outbox.find(x => x.intent_key === lease.intent_key && x.lease_token === lease.lease_token)
      if (!o) return false
      o.envelope_fingerprint = fingerprint
      return true
    },
    finish: async (lease, delivery) => {
      const o = outbox.find(x => x.intent_key === lease.intent_key && x.lease_token === lease.lease_token)
      if (!o) return false
      o.status = delivery.outcome; o.lease_token = null; o.last_error = delivery.outcome === "accepted" ? null : delivery.error
      return true
    },
  }
  return { db, clubs, outbox, stored: (id = CLUB) => clubs.get(id)!.state }
}
const resend = () => vi.fn<typeof fetch>(async () => Response.json({ id: "provider-fixture" }))

describe("the reminder email job", () => {
  it("is off unless PLATYPUS_REMINDER_EMAIL=on, and then shares the assignment email's settings and test limits", () => {
    const env: Record<string, string> = { RESEND_API_KEY: MAIL.key, PLATYPUS_MAIL_FROM: MAIL.from, PLATYPUS_MAIL_ORIGIN: ORIGIN, PLATYPUS_ASSIGNMENT_EMAIL: "on" }
    const get = (name: string) => env[name]
    expect(reminderEmailConfig(get)).toBeNull()
    env.PLATYPUS_REMINDER_EMAIL = "yes"
    expect(reminderEmailConfig(get)).toBeNull()
    env.PLATYPUS_REMINDER_EMAIL = "on"
    delete env.PLATYPUS_ASSIGNMENT_EMAIL
    expect(reminderEmailConfig(get)).toEqual(MAIL)
    Object.assign(env, { PLATYPUS_MAIL_ALLOWLIST: `${MAYA}, ${JORDAN}`, PLATYPUS_MAIL_DAILY_CAP: "5", PLATYPUS_MAIL_SUBJECT_PREFIX: "[Test]" })
    expect(reminderEmailConfig(get)).toEqual({ ...MAIL, allowlist: [MAYA, JORDAN], dailyCap: 5, subjectPrefix: "[Test]" })
    expect(testClubsOnly(reminderEmailConfig(get)!)).toBe(true)
    env.PLATYPUS_MAIL_ALLOWLIST = ""
    expect(testClubsOnly(reminderEmailConfig(get)!)).toBe(true)
    delete env.PLATYPUS_MAIL_ALLOWLIST
    expect(testClubsOnly(reminderEmailConfig(get)!)).toBe(false)
    env.PLATYPUS_MAIL_DAILY_CAP = "many"
    expect(reminderEmailConfig(get)).toBeNull()
  })

  it("sends each email once through Resend at the person's time and writes the result back", async () => {
    const { db, outbox, stored } = fakeDb(club())
    const send = resend()
    const mail = { ...MAIL, subjectPrefix: "[Test]" }
    expect(await runReminderEmail(db, mail, send, at(7))).toMatchObject({ sent: 0 })
    expect(send).not.toHaveBeenCalled()
    expect(await runReminderEmail(db, mail, send, at(8, 15))).toMatchObject({ sent: 1, queued: 1 })
    expect(send).toHaveBeenCalledTimes(1)
    const [url, init] = send.mock.calls[0]!
    expect(url).toBe("https://api.resend.com/emails")
    expect(new Headers(init?.headers).get("idempotency-key")).toBe(`platypus/reminder/${CLUB}/${TODAY}/maya`)
    const envelope = JSON.parse(String(init?.body))
    expect(envelope).toMatchObject({ from: mail.from, to: [MAYA] })
    expect(envelope.subject).toMatch(/^\[Test\] /)
    expect(outbox).toMatchObject([{ status: "accepted", intent_key: `${TODAY}/maya` }])
    expect(recordedEmails(stored()).find(e => e.recipientId === "maya")?.outcome).toBe("sent")
    // Later runs the same day send nothing more for Maya; Jordan's evening email goes out at 18:00.
    await runReminderEmail(db, mail, send, at(12))
    expect(send).toHaveBeenCalledTimes(1)
    await runReminderEmail(db, mail, send, at(18, 0))
    expect(send).toHaveBeenCalledTimes(2)
    expect(JSON.parse(String(send.mock.calls[1]![1]?.body)).to).toEqual([JORDAN])
    expect(recordedEmails(stored()).map(e => e.outcome)).toEqual(["sent", "sent"])
  })

  it("sends a test club's email only to allowlisted addresses, and production never touches a test club", async () => {
    const production = fakeDb(club(), true), send = resend()
    const untouched = production.stored()
    await runReminderEmail(production.db, MAIL, send, at(8, 15))
    expect(send).not.toHaveBeenCalled()
    expect(production.outbox).toEqual([])
    expect(production.stored()).toBe(untouched)
    expect(production.clubs.get(CLUB)!.version).toBe(1)

    const listed = fakeDb(club(), true)
    await runReminderEmail(listed.db, { ...MAIL, allowlist: [MAYA] }, send, at(8, 15))
    expect(send).toHaveBeenCalledTimes(1)
    expect(recordedEmails(listed.stored())[0]).toMatchObject({ outcome: "sent" })

    const other = fakeDb(club(), true)
    await runReminderEmail(other.db, { ...MAIL, allowlist: ["someone@ridgeline-club.org"] }, send, at(8, 15))
    expect(send).toHaveBeenCalledTimes(1)
    expect(recordedEmails(other.stored())[0]).toMatchObject({ outcome: "not_sent", notSentReason: "not_on_allowlist" })
    expect(other.outbox).toEqual([])
  })

  it("keeps Preview and production apart in one shared database", async () => {
    const TEST_CLUB = "99999999-2222-4333-8444-555555555555"
    const fake = fakeDb(club(), false, [{ id: TEST_CLUB, name: "Test Club", state: club(), version: 1, timezone: ZONE, is_test: true }])
    const send = resend()
    const preview = { ...MAIL, allowlist: [MAYA], subjectPrefix: "[Preview]" }
    // Production records the real club's email but has not sent it yet (its cap is used up); then a Preview run comes. It must
    // not claim, fail or mark that row, or write the real club.
    await runReminderEmail(fake.db, { ...MAIL, dailyCap: 0 }, send, at(8, 15))
    expect(send).not.toHaveBeenCalled()
    expect(fake.outbox.filter(o => o.club_id === CLUB)).toMatchObject([{ status: "pending", attempts: 0 }])
    expect(fake.outbox.filter(o => o.club_id === TEST_CLUB)).toEqual([])
    const realBefore = structuredClone(fake.clubs.get(CLUB)!)
    await runReminderEmail(fake.db, preview, send, at(8, 20))
    expect(send.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).subject.startsWith("[Preview] "))).toEqual([true])
    expect(fake.outbox.find(o => o.club_id === CLUB)).toMatchObject({ status: "pending", attempts: 0, lease_token: null, last_error: null })
    expect(fake.clubs.get(CLUB)).toEqual(realBefore)
    expect(fake.outbox.find(o => o.club_id === TEST_CLUB)).toMatchObject({ status: "accepted" })
    expect(recordedEmails(fake.stored(TEST_CLUB))[0]).toMatchObject({ recipientId: "maya", outcome: "sent" })
    // Production then sends the real club's email and leaves the test club's record and outbox alone.
    const testBefore = structuredClone(fake.clubs.get(TEST_CLUB)!)
    const live = resend()
    await runReminderEmail(fake.db, MAIL, live, at(8, 30))
    expect(live).toHaveBeenCalledTimes(1)
    expect(JSON.parse(String(live.mock.calls[0]![1]?.body)).subject.startsWith("[Preview]")).toBe(false)
    expect(recordedEmails(fake.stored())[0]).toMatchObject({ recipientId: "maya", outcome: "sent" })
    expect(fake.clubs.get(TEST_CLUB)).toEqual(testBefore)
  })

  it("counts the daily cap per environment, so Preview tests and production do not use up each other's cap", async () => {
    const TEST_CLUB = "99999999-2222-4333-8444-555555555555"
    const fake = fakeDb(club(), false, [{ id: TEST_CLUB, name: "Test Club", state: club(), version: 1, timezone: ZONE, is_test: true }])
    const send = resend()
    await runReminderEmail(fake.db, { ...MAIL, dailyCap: 1 }, send, at(8, 15))
    expect(send).toHaveBeenCalledTimes(1)
    await runReminderEmail(fake.db, { ...MAIL, allowlist: [MAYA], dailyCap: 1 }, send, at(8, 20))
    expect(send).toHaveBeenCalledTimes(2)
    await runReminderEmail(fake.db, { ...MAIL, allowlist: [JORDAN], dailyCap: 1 }, send, at(18, 5))
    expect(send).toHaveBeenCalledTimes(2)
  })

  it("honors a daily cap of zero by sending nothing and keeping the email queued", async () => {
    const { db, stored } = fakeDb(club()), send = resend()
    await runReminderEmail(db, { ...MAIL, dailyCap: 0 }, send, at(8, 15))
    expect(send).not.toHaveBeenCalled()
    expect(recordedEmails(stored())[0]).toMatchObject({ outcome: "queued" })
  })

  it("retries the club write on the newest copy when someone saved first", async () => {
    const fake = fakeDb(club()), send = resend()
    const save = fake.db.save
    let lost = 1
    fake.db.save = async (...args) => { if (lost-- > 0) { fake.clubs.get(CLUB)!.version++; return false } return save(...args) }
    await runReminderEmail(fake.db, MAIL, send, at(8, 15))
    expect(send).toHaveBeenCalledTimes(1)
    expect(deliveriesOf(fake.stored()).filter(d => d.recipientId === "maya").every(d => d.outcome === "sent")).toBe(true)
  })
})
