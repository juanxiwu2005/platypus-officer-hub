// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  ASSIGNMENT_EMAIL_VARIANTS, assignmentEmailConfig, assignmentEmailCopy, assignmentEmailHtml, assignmentEmailVariant, runAssignmentQueue,
} from "../../netlify/lib/assignmentEmail.mts"
import type { EmailEventRow } from "./usage/contract.ts"
import { mailRef } from "./usage/mailRef.ts"

const db = { url: "https://fictional.supabase.co", key: "sb_secret_fixture" }
const mail = { key: "re_fixture", from: "Platypus <officers@example.test>", origin: "https://club.example.test", html: false }
const ref = mailRef("test-club", "task-intent")
const lease = { club_id: "test-club", intent_key: "task-intent", lease_token: "test-lease", attempts: 1, envelope_fingerprint: null as string | null }
const recipient = { address: "verified@example.test", taskId: "task 1", eventId: null }
const accepted = () => Response.json({ id: "provider-fixture" })

function outbox(changes: { recipient?: typeof recipient | null; fingerprint?: string; prepared?: boolean } = {}) {
  const calls: { name: string; body: unknown }[] = []
  const pending = "recipient" in changes ? changes.recipient : recipient
  const fetcher = vi.fn<typeof fetch>(async (input, options) => {
    const name = String(input).split("/").at(-1)!
    calls.push({ name, body: JSON.parse(String(options?.body)) })
    switch (name) {
      case "claim_assignment_mail": return Response.json([{ ...lease, envelope_fingerprint: changes.fingerprint ?? null }])
      case "assignment_mail_recipient": return Response.json(pending)
      case "prepare_assignment_mail": return Response.json(changes.prepared ?? true)
      case "finish_assignment_mail": return Response.json(true)
      default: throw new Error("Unexpected database request")
    }
  })
  vi.stubGlobal("fetch", fetcher)
  return calls
}

afterEach(() => vi.unstubAllGlobals())

describe("assignment email queue", () => {
  it("requires both opt-in and complete, HTTPS configuration", () => {
    const env: Record<string, string> = { RESEND_API_KEY: mail.key, PLATYPUS_MAIL_FROM: mail.from, PLATYPUS_MAIL_ORIGIN: mail.origin }
    const get = (name: string) => env[name]
    expect(assignmentEmailConfig(get)).toBeNull()
    env.PLATYPUS_ASSIGNMENT_EMAIL = "on"
    expect(assignmentEmailConfig(get)).toEqual(mail)
    env.PLATYPUS_MAIL_ORIGIN = "https://club.example.test/#other"
    expect(assignmentEmailConfig(get)).toBeNull()
  })

  it("sends only the leased verified address, persists a fingerprint before sending, and records acceptance", async () => {
    const calls = outbox()
    const send = vi.fn<typeof fetch>(async (url, options) => {
      expect(url).toBe("https://api.resend.com/emails")
      expect(calls.at(-1)).toEqual({ name: "prepare_assignment_mail", body: expect.objectContaining({ p_fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/) }) })
      expect(new Headers(options?.headers).get("idempotency-key")).toBe("platypus/assignment/test-club/task-intent")
      const envelope = JSON.parse(String(options?.body))
      expect(envelope.to).toEqual([recipient.address])
      expect(envelope.text).toContain(`https://club.example.test/?m=${ref}#/events?node=task+1`)
      return accepted()
    })
    expect(await runAssignmentQueue(db, mail, send)).toEqual([{ status: "fulfilled", value: true }])
    expect(calls.at(-1)).toEqual({ name: "finish_assignment_mail", body: expect.objectContaining({ p_outcome: "accepted", p_provider_id: "provider-fixture" }) })
  })

  it("leaves a transient rejection for the same key and honors the retry interval", async () => {
    const calls = outbox()
    const send = vi.fn<typeof fetch>(async () => Response.json({ name: "rate_limit_exceeded" }, { status: 429, headers: { "retry-after": "151" } }))
    await runAssignmentQueue(db, mail, send)
    expect(calls.at(-1)).toEqual({ name: "finish_assignment_mail", body: expect.objectContaining({ p_outcome: "pending", p_retry_seconds: 151 }) })
  })

  it("never sends when membership, the original envelope or the lease changed", async () => {
    for (const fixture of [{ recipient: null }, { fingerprint: "f".repeat(64) }, { prepared: false }]) {
      const calls = outbox(fixture)
      const send = vi.fn<typeof fetch>(async () => accepted())
      await runAssignmentQueue(db, mail, send)
      expect(send).not.toHaveBeenCalled()
      if (fixture.prepared === false) expect(calls.at(-1)?.name).toBe("prepare_assignment_mail")
      else expect(calls.at(-1)?.body).toMatchObject({ p_outcome: "failed" })
    }
  })

  it("reads the test-phase limits and pauses the worker when one is set but unreadable", () => {
    const env: Record<string, string> = {
      PLATYPUS_ASSIGNMENT_EMAIL: "on", RESEND_API_KEY: mail.key, PLATYPUS_MAIL_FROM: mail.from, PLATYPUS_MAIL_ORIGIN: mail.origin,
      PLATYPUS_MAIL_ALLOWLIST: " Tester@Example.test, second@example.test ", PLATYPUS_MAIL_DAILY_CAP: "80", PLATYPUS_MAIL_SUBJECT_PREFIX: "[Test]",
    }
    const get = (name: string) => env[name]
    expect(assignmentEmailConfig(get)).toEqual({ ...mail, allowlist: ["tester@example.test", "second@example.test"], dailyCap: 80, subjectPrefix: "[Test]" })
    expect(assignmentEmailConfig(name => name === "PLATYPUS_MAIL_DAILY_CAP" ? "eighty" : get(name))).toBeNull()
    expect(assignmentEmailConfig(name => name === "PLATYPUS_MAIL_ALLOWLIST" ? "not-an-address" : get(name))).toBeNull()
    expect(assignmentEmailConfig(name => name === "PLATYPUS_MAIL_SUBJECT_PREFIX" ? "x".repeat(41) : get(name))).toBeNull()
    expect(assignmentEmailConfig(name => name === "PLATYPUS_MAIL_ALLOWLIST" ? "" : get(name))?.allowlist).toEqual([])
  })

  it("turns the HTML body on only with PLATYPUS_MAIL_HTML=on", () => {
    const env: Record<string, string> = { PLATYPUS_ASSIGNMENT_EMAIL: "on", RESEND_API_KEY: mail.key, PLATYPUS_MAIL_FROM: mail.from, PLATYPUS_MAIL_ORIGIN: mail.origin }
    expect(assignmentEmailConfig(name => env[name])?.html).toBe(false)
    expect(assignmentEmailConfig(name => name === "PLATYPUS_MAIL_HTML" ? "yes" : env[name])?.html).toBe(false)
    expect(assignmentEmailConfig(name => name === "PLATYPUS_MAIL_HTML" ? "on" : env[name])?.html).toBe(true)
  })

  it("tags the email with its kind and ref, links with the ref, and keeps the envelope identical across retries", async () => {
    expect(ref).toMatch(/^[a-f0-9]{16}$/)
    const envelopes: string[] = []
    for (let attempt = 0; attempt < 2; attempt += 1) {
      outbox()
      await runAssignmentQueue(db, mail, vi.fn<typeof fetch>(async (_url, options) => { envelopes.push(String(options?.body)); return accepted() }))
    }
    expect(envelopes[0]).toBe(envelopes[1])
    const envelope = JSON.parse(envelopes[0])
    expect(envelope.tags).toEqual([{ name: "kind", value: "task_assigned" }, { name: "ref", value: ref }])
    expect(envelope.text).toContain(`https://club.example.test/?m=${ref}#/`)
    expect(envelope).not.toHaveProperty("html")
  })

  it("adds an escaped HTML body with the task link when HTML is on", async () => {
    outbox({ recipient: { ...recipient, taskTitle: `<script>alert("x")</script> & "more"`, clubName: "Fictional <b>Club</b>" } as typeof recipient })
    let html = ""
    await runAssignmentQueue(db, { ...mail, html: true }, vi.fn<typeof fetch>(async (_url, options) => {
      const envelope = JSON.parse(String(options?.body))
      html = envelope.html
      expect(envelope.text).not.toContain("<p>")
      return accepted()
    }))
    expect(html).toContain(`<a href="https://club.example.test/?m=${ref}#/events?node=task+1">`)
    expect(html.match(/<a /g)).toHaveLength(1)
    expect(html).not.toMatch(/<script|<b>|<img|src=|url\(/i)
    expect(html).toContain("&lt;script&gt;")
    expect(html).toContain("Fictional &lt;b&gt;Club&lt;/b&gt;")
  })

  it("records a sent event only after the provider accepts the email, and ignores recorder failures", async () => {
    const calls = outbox()
    const rows: EmailEventRow[] = []
    expect(await runAssignmentQueue(db, mail, vi.fn<typeof fetch>(async () => accepted()), Date.now(), async row => { rows.push(row) }))
      .toEqual([{ status: "fulfilled", value: true }])
    expect(calls.at(-1)?.name).toBe("finish_assignment_mail")
    expect(rows).toEqual([{
      type: "sent", ref, provider_id: "provider-fixture", club_id: "test-club", intent_key: "task-intent", recipient_id: null,
      task_id: "task 1", svix_id: null, link_kind: null, occurred_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T.*Z$/),
    }])

    const record = vi.fn(async () => { throw new Error("usage store down") })
    outbox()
    await runAssignmentQueue(db, mail, vi.fn<typeof fetch>(async () => Response.json({ name: "rate_limit_exceeded" }, { status: 429 })), Date.now(), record)
    outbox({ recipient: null })
    await runAssignmentQueue(db, mail, vi.fn<typeof fetch>(async () => accepted()), Date.now(), record)
    outbox()
    await runAssignmentQueue(db, mail, vi.fn<typeof fetch>(async () => Response.json({ name: "validation_error" }, { status: 422 })), Date.now(), record)
    expect(record).not.toHaveBeenCalled()
    outbox()
    expect(await runAssignmentQueue(db, mail, vi.fn<typeof fetch>(async () => accepted()), Date.now(), record))
      .toEqual([{ status: "fulfilled", value: true }])
    expect(record).toHaveBeenCalledOnce()
  })

  it("skips an address that is not on the test allowlist and marks the subject", async () => {
    const calls = outbox()
    const send = vi.fn<typeof fetch>(async () => accepted())
    await runAssignmentQueue(db, { ...mail, allowlist: ["someone-else@example.test"] }, send)
    expect(send).not.toHaveBeenCalled()
    expect(calls.at(-1)).toEqual({ name: "finish_assignment_mail", body: expect.objectContaining({ p_outcome: "failed", p_error: "not_on_test_allowlist" }) })

    outbox()
    const marked = vi.fn<typeof fetch>(async (_url, options) => {
      expect(JSON.parse(String(options?.body)).subject).toBe("[Test] You have a new task in Platypus")
      return accepted()
    })
    await runAssignmentQueue(db, { ...mail, allowlist: ["verified@example.test"], subjectPrefix: "[Test]" }, marked)
    expect(marked).toHaveBeenCalledOnce()
  })

  it("claims only what the daily cap still allows and claims nothing once it is reached", async () => {
    const now = Date.parse("2026-12-12T12:00:00Z")
    for (const [sentToday, expectedLimit] of [[78, 2], [80, 0], [10, 4]] as const) {
      const requests: string[] = []
      const claimed: unknown[] = []
      vi.stubGlobal("fetch", vi.fn<typeof fetch>(async (input, options) => {
        const url = String(input)
        requests.push(url)
        if (url.includes("/notification_outbox?")) return Response.json(Array.from({ length: sentToday }, (_, i) => ({ intent_key: `k${i}` })))
        if (url.endsWith("/claim_assignment_mail")) { claimed.push(JSON.parse(String(options?.body)).p_limit); return Response.json([]) }
        throw new Error("Unexpected database request")
      }))
      expect(await runAssignmentQueue(db, { ...mail, dailyCap: 80 }, vi.fn<typeof fetch>(), now)).toEqual([])
      expect(requests[0]).toContain("status=in.(accepted,delivered)")
      expect(requests[0]).toContain(`finished_at=gte.${encodeURIComponent("2026-12-11T12:00:00.000Z")}`)
      expect(claimed).toEqual(expectedLimit === 0 ? [] : [expectedLimit])
    }
  })
})

describe("assignment email copy", () => {
  const href = "https://club.example.test/#/events?node=task+1"
  const full = {
    address: "verified@example.test", taskId: "task 1", eventId: "event 1", recipientName: "Maya Chen", senderName: "Alex Rivera",
    taskTitle: "Book the room", deadline: "2026-12-20", eventName: "Spring Pitch Night", clubName: "Fictional Founders Club",
  }

  it("keeps the same version for the same email and uses every version across emails", () => {
    expect(assignmentEmailVariant("club", "intent")).toBe(assignmentEmailVariant("club", "intent"))
    const seen = new Set(Array.from({ length: 64 }, (_, index) => assignmentEmailVariant("club", `intent-${index}`)))
    expect(seen).toEqual(new Set(Array.from({ length: ASSIGNMENT_EMAIL_VARIANTS }, (_, index) => index)))
  })

  it("names the member, the assigner, the task, the deadline, the event and the club in every version", () => {
    const subjects = new Set<string>()
    for (let variant = 0; variant < ASSIGNMENT_EMAIL_VARIANTS; variant += 1) {
      const copy = assignmentEmailCopy(full, href, variant)
      subjects.add(copy.subject)
      for (const part of ["Maya", "Book the room", "Dec 20", href, "Fictional Founders Club"]) expect(copy.text).toContain(part)
      expect(copy.text).not.toContain("Chen")
      expect(copy.subject).not.toMatch(/[\r\n]/)
    }
    expect(subjects.size).toBe(ASSIGNMENT_EMAIL_VARIANTS)
    expect(assignmentEmailCopy(full, href, 0).subject).toBe("Alex picked you for Spring Pitch Night")
  })

  it("falls back to friendly generic wording when details are missing", () => {
    for (let variant = 0; variant < ASSIGNMENT_EMAIL_VARIANTS; variant += 1) {
      const copy = assignmentEmailCopy({ address: "verified@example.test", taskId: "task 1", eventId: null }, href, variant)
      expect(copy.text).toContain(href)
      expect(copy.text).not.toMatch(/undefined|null/)
      expect(copy.subject).not.toMatch(/undefined|null/)
    }
  })

  it("renders the HTML body as escaped paragraphs with one descriptive task link", () => {
    for (let variant = 0; variant < ASSIGNMENT_EMAIL_VARIANTS; variant += 1) {
      const copy = assignmentEmailCopy({ ...full, taskTitle: `Fish & <chips>` }, href, variant)
      const html = assignmentEmailHtml(copy, href)
      expect(html).toMatch(/^<!doctype html>\n<html lang="en">/)
      expect(html.match(/<a href="([^"]+)">([^<]+)<\/a>/)?.slice(1)).toEqual([href, expect.not.stringContaining("http")])
      expect(html.match(/<a /g)).toHaveLength(1)
      expect(html).not.toContain("<chips>")
      expect(html).toContain("<br>")
    }
  })

  it("strips line breaks and control characters from club-entered text and shortens long titles", () => {
    const copy = assignmentEmailCopy({ ...full, taskTitle: `Line one\r\nBcc: someone@example.test ${"x".repeat(200)}`, deadline: "soon" }, href, 2)
    expect(copy.subject).not.toMatch(/[\r\n]/)
    expect(copy.subject.length).toBeLessThan(120)
    expect(copy.text).not.toContain("due soon")
  })
})
