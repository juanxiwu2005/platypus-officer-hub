// @vitest-environment node
import assert from "node:assert/strict"
import { describe, it } from "vitest"
import type { MailConfig } from "../../netlify/lib/assignmentEmail.mts"
import { planClubReminderMail, reminderWindow, runDailyReminderEmails } from "../../netlify/lib/reminderEmail.mts"
import { operationalEmail } from "../lib/operationalEmail"
import { seedDemo } from "../data/seed"
import { saveClubRules } from "../data/settings"
import { addDays } from "../lib/dates"
import { isReminderRuntime } from "../reminders/runtime"
import { createReminderRuntime } from "../reminders/engine"
import { defaultReminderRules, latestStartWithExtraDays } from "../reminders/timing"
import { PRIVACY_POLICY_VERSION } from "./client/consent"
import type { ClubRow } from "./handler"
import type { Node } from "../data/types"

const creation = "2026-12-14"
const start = "2026-12-16"
const due = "2026-12-18"
const address = "officer@members.fixture.edu"
const alternate = "another@members.fixture.edu"
const mail = { key: "re_fixture", from: "Platypus <officer@fixture.edu>", origin: "https://club.fixture.edu" }
const targets = [{ person_id: "alex", address }, { person_id: "maya", address: alternate }]
const now = Date.parse("2026-12-14T15:00:00Z")
const db = { url: "https://fixture.supabase.co", key: "sb_secret_fixture" }

function fixture(): ClubRow {
  const state = seedDemo(creation)
  state.reminderRuntime = createReminderRuntime(creation)
  state.org.settings = { ...state.org.settings, reminderMode: "auto_email" }
  state.events = []
  const createTask = (id: string, ownerId: string): Node => ({
    ...state.nodes[0], id, ownerId, eventId: null, stepKey: null, title: `Task ${id}`, createdOn: creation,
    dependsOn: [], estDays: 1, ownerVersion: 1, clubDeadline: due, latestStart: "2026-12-17", status: "accepted",
  })
  state.nodes = [createTask("one", "alex"), createTask("two", "alex"), createTask("other", "maya"),
    { ...createTask("done", "alex"), status: "done" }]
  state.people = state.people.map(person => ({ ...person,
    accountEmail: targets.find(t => t.person_id === person.id)?.address,
    setupCompletedOn: creation, latestStartExtraWorkdays: 1, remindAt: person.id === "maya" ? "evening" : "morning",
    reminderEmailConsent: { acceptedOn: creation, policyVersion: PRIVACY_POLICY_VERSION },
  }))
  return { id: "test-club", invite_code: "not-used", version: 1, name: "Fictional club", timezone: "America/Phoenix", state }
}

describe("daily reminder mail", () => {
  it("uses the three current timings, grouping two tasks into one member email at the member's time", () => {
    const club = fixture()
    assert.deepEqual(defaultReminderRules().map(rule => rule.anchor), ["created", "latest_start", "due"])
    assert.equal(latestStartWithExtraDays(due, 1, 0), "2026-12-17")
    assert.equal(latestStartWithExtraDays(due, 1, 1), start)
    assert.equal(latestStartWithExtraDays("2026-12-21", 1, 0), "2026-12-18")
    const groups = planClubReminderMail(club, creation, targets, [], mail)
    assert.deepEqual(groups.map(group => [group.recipientId, group.window, group.digest.nodeIds]), [
      ["alex", "morning", ["one", "two"]], ["maya", "evening", ["other"]],
    ])
    assert.ok(groups.every(group => group.deliveries.every(row => row.reason === "created")))
    const starts = planClubReminderMail(club, start, targets, [], mail)
    assert.ok(starts.length === 2 && starts.every(group => group.deliveries.every(row => row.reason === "start" && row.due === due)))
    const deadlines = planClubReminderMail(club, due, targets, [], mail)
    assert.ok(deadlines.length === 2 && deadlines.every(group => group.deliveries.every(row => row.reason === "due" && row.nodeId !== "done")))
    assert.equal(planClubReminderMail(club, "2026-12-19", targets, [], mail).length, 0)
    assert.equal(reminderWindow(club.timezone, now), "morning")
    assert.equal(reminderWindow(club.timezone, now + 10 * 60 * 60 * 1000), "evening")
  })

  it("rejects placeholders, missing consent, mismatched accounts and unlisted test clubs", () => {
    assert.equal(operationalEmail("member@example.org"), null)
    assert.equal(operationalEmail("member@preview.example.com"), null)
    assert.equal(operationalEmail("member@example.edu"), null)
    assert.equal(operationalEmail("one@localhost"), null)
    assert.equal(operationalEmail("one@not-a-mailbox.test"), null)
    assert.equal(operationalEmail("  Student@ASU.edu "), "student@asu.edu")
    const club = fixture()
    const check = (expected: string[], control: MailConfig = mail) => assert.deepEqual(
      planClubReminderMail(club, creation, targets, [], control).map(group => group.recipientId), expected,
    )
    club.state.people = club.state.people.map(person => person.id === "maya" ? { ...person, reminderEmailConsent: undefined } : person)
    check(["alex"])
    club.is_test = true
    check([])
    check(["alex"], { ...mail, allowlist: [address] })
    assert.deepEqual(planClubReminderMail(club, creation, [{ person_id: "alex", address: alternate }], [], { ...mail, allowlist: [alternate] }), [])
  })

  it("does not repeat accepted assignment mail as a creation-stage reminder", () => {
    const group = planClubReminderMail(fixture(), creation, targets, [{ recipient_id: "alex", node_id: "one", owner_version: "1" }], mail)[0]
    assert.deepEqual(group.digest.nodeIds, ["two"])
  })

  it("includes urgent club work only in the president's existing daily envelope", () => {
    const club = fixture()
    const urgent: Node = { ...club.state.nodes[0], id: "late", title: "Confirm the spending request", ownerId: "maya",
      clubDeadline: "2026-12-10", latestStart: "2026-12-09", createdOn: "2026-12-03" }
    club.state.nodes.push(urgent)
    const groups = planClubReminderMail(club, creation, targets, [], mail)
    const president = groups.find(group => group.recipientId === "alex")!
    const member = groups.find(group => group.recipientId === "maya")!
    assert.deepEqual(president.digest.urgentNodeIds, ["late"])
    assert.deepEqual(president.digest.nodeIds, ["one", "two"])
    assert.match(JSON.parse(president.envelope).text, /Urgent club tasks[\s\S]*Confirm the spending request[\s\S]*Task one/)
    assert.doesNotMatch(member.envelope, /Urgent club tasks/)
    assert.ok(president.deliveries.every(delivery => delivery.ownerId === "alex"))

    club.state.nodes = [urgent]
    const only = planClubReminderMail(club, creation, targets, [], mail)
    assert.equal(only.length, 1)
    assert.deepEqual(only[0].digest.urgentNodeIds, ["late"])
    assert.deepEqual(only[0].deliveries, [])
    assert.ok(isReminderRuntime({ ...createReminderRuntime(creation), sequence: 1, digests: [{
      ...only[0].digest, id: "reminder-digest:1", via: "automatic", sentOn: creation, providerId: "provider-fixture",
      acceptedAt: new Date(now).toISOString(),
    }] }))

    club.state.people = club.state.people.map(person => person.id === "alex" ? { ...person, reminderEmailConsent: undefined } : person)
    assert.deepEqual(planClubReminderMail(club, creation, targets, [], mail), [])
  })

  it("applies the President's seven-day cap to actual mail without bypassing the daily limit", () => {
    const club = fixture()
    const state = club.state
    const urgent: Node = { ...state.nodes[0], id: "late", title: "Confirm the spending request", ownerId: "maya",
      clubDeadline: "2026-12-10", latestStart: "2026-12-09", createdOn: "2026-12-03" }
    state.nodes.push(urgent)
    const template = planClubReminderMail(club, creation, targets, [], mail).find(group => group.recipientId === "alex")!
    const history = (count: number, includeToday = false) => {
      const runtime = createReminderRuntime(creation)
      runtime.sequence = count
      runtime.digests = Array.from({ length: count }, (_, index) => {
        const day = addDays(creation, index - count + Number(includeToday))
        return { ...template.digest, id: `reminder-digest:${index + 1}`, version: 1, source: "rules", channel: "email",
          nodeIds: [], taskUrls: [], preparedOn: day, sentOn: day, via: "automatic", providerId: `fixture-${index}`,
          acceptedAt: new Date(`${day}T15:00:00Z`).toISOString() }
      })
      return runtime
    }
    state.org.settings.permissions = { ...state.org.settings.permissions, "reminders.edit": "everyone" }
    const memberState = { ...state, viewerId: "maya" }
    assert.equal(saveClubRules(memberState, { weeklyReminderEmailLimit: 3 }), memberState)
    const presidentState = saveClubRules(state, { weeklyReminderEmailLimit: 3 })
    assert.equal(presidentState.org.settings.weeklyReminderEmailLimit, 3)
    assert.equal(presidentState.nodes, state.nodes)

    const alexPlan = () => planClubReminderMail(club, creation, targets, [], mail).find(group => group.recipientId === "alex")
    state.reminderRuntime = history(3)
    assert.ok(alexPlan())
    state.org.settings.weeklyReminderEmailLimit = 3
    assert.equal(alexPlan(), undefined)
    state.org.settings.weeklyReminderEmailLimit = undefined
    state.reminderRuntime = history(6)
    assert.equal(alexPlan(), undefined)
    state.org.settings.weeklyReminderEmailLimit = 10
    assert.ok(alexPlan())
    state.org.settings.weeklyReminderEmailLimit = "unlimited"
    assert.ok(alexPlan())
    state.reminderRuntime = history(6, true)
    assert.equal(alexPlan(), undefined)
  })

  it("enqueues only the matching window, checks a fingerprint before Resend, and persists acceptance", async () => {
    const calls: { name: string; body: Record<string, unknown> }[] = []
    const original = globalThis.fetch
    globalThis.fetch = async (input, options) => {
      const name = String(input).split("/").at(-1)!
      calls.push({ name, body: JSON.parse(String(options?.body ?? "{}")) })
      if (name.startsWith("clubs?")) return Response.json([{ id: "test-club", timezone: "America/Phoenix" }])
      if (name === "club_workspace_by_id") return Response.json(fixture())
      if (name === "reminder_mail_targets") return Response.json(targets)
      if (name === "reminder_mail_prior_assignments") return Response.json([])
      if (name === "enqueue_reminder_mail" || name === "prepare_reminder_mail" || name === "finish_reminder_mail") return Response.json(true)
      if (name === "claim_reminder_mail") return Response.json([{
        club_id: "test-club", intent_key: `${creation}/alex`, recipient_id: "alex", day: creation,
        lease_token: "test-lease", attempts: 1, envelope_fingerprint: null,
      }])
      throw new Error(`Unexpected request ${name}`)
    }
    try {
      let expectedKey = ""
      const simulateProvider: typeof fetch = async (url, options) => {
        assert.equal(url, "https://api.resend.com/emails")
        const prepare = calls.at(-1)!
        assert.equal(prepare.name, "prepare_reminder_mail")
        assert.match(String(prepare.body.p_fingerprint), /^[a-f0-9]{64}$/)
        const key = new Headers(options?.headers).get("idempotency-key")!
        if (expectedKey) assert.equal(key, expectedKey)
        expectedKey = key
        const envelope = JSON.parse(String(options?.body))
        assert.deepEqual(envelope.to, [address])
        assert.match(envelope.text, /Task one[\s\S]*Task two/)
        return Response.json({ id: "provider-fixture" })
      }
      assert.equal(await runDailyReminderEmails(db, mail, now, simulateProvider), false)
      assert.equal(await runDailyReminderEmails(db, mail, now, simulateProvider), false)
      const jobs = calls.filter(call => call.name === "enqueue_reminder_mail")
      assert.deepEqual(jobs.map(call => [call.body.p_person, call.body.p_day]), [["alex", creation], ["alex", creation]])
      assert.equal(calls.at(-1)?.body.p_outcome, "accepted")
      assert.equal(calls.at(-1)?.body.p_provider_id, "provider-fixture")
      assert.equal((calls.at(-1)?.body.p_digest as { intendedEmail: unknown }).intendedEmail, null)
      assert.equal((calls.at(-1)?.body.p_deliveries as Array<unknown>).length, 2)
    } finally { globalThis.fetch = original }
  })
})
