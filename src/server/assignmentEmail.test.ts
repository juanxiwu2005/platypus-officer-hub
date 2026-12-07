// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest"
import { assignmentEmailConfig, runAssignmentQueue } from "../../netlify/lib/assignmentEmail.mts"

const db = { url: "https://fictional.supabase.co", key: "sb_secret_fixture" }
const mail = { key: "re_fixture", from: "Platypus <officers@example.test>", origin: "https://club.example.test" }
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
      expect(envelope.text).toContain("https://club.example.test/#/events?node=task+1")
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
})
