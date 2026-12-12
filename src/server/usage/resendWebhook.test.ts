// @vitest-environment node
import { createHmac } from "node:crypto"
import { describe, expect, it, vi } from "vitest"
import type { EmailEventRow, SentEmail, UsageDb, UsageMode } from "./contract.ts"
import { handleResendWebhook, verifySvix } from "./resendWebhook.ts"

const key = Buffer.from("fictional-webhook-signing-key-32b")
const secret = `whsec_${key.toString("base64")}`
const now = Date.parse("2026-12-12T18:00:00Z")
const origin = "https://club.example.test"
const ref = "0123456789abcdef"
const sentRow: SentEmail = { ref, provider_id: "provider-fixture", club_id: "test-club", intent_key: "task-intent", recipient_id: null, task_id: "task 1" }

function signed(body: unknown, options: { id?: string; at?: number; signingKey?: Buffer; extra?: string } = {}) {
  const rawBody = typeof body === "string" ? body : JSON.stringify(body)
  const id = options.id ?? "msg_fixture1", timestamp = String(Math.floor((options.at ?? now) / 1000))
  const signature = createHmac("sha256", options.signingKey ?? key).update(`${id}.${timestamp}.${rawBody}`).digest("base64")
  const headers = new Headers({ "svix-id": id, "svix-timestamp": timestamp, "svix-signature": `${options.extra ? `${options.extra} ` : ""}v1,${signature}` })
  return { headers, rawBody, now }
}

function fakeDb(changes: { byProvider?: SentEmail | null; byRef?: SentEmail | null; insert?: "ok" | "duplicate" | "skipped" | Error } = {}) {
  const inserted: { row: EmailEventRow; mode: UsageMode }[] = []
  const db = {
    sentEmailByProvider: vi.fn(async () => changes.byProvider === undefined ? sentRow : changes.byProvider),
    sentEmailByRef: vi.fn(async () => changes.byRef ?? null),
    insertEmailEvent: vi.fn(async (row: EmailEventRow, mode: UsageMode) => {
      if (changes.insert instanceof Error) throw changes.insert
      inserted.push({ row, mode })
      return changes.insert ?? "ok"
    }),
  }
  return { db: db as unknown as UsageDb, calls: db, inserted }
}

const event = (type: string, data: Record<string, unknown> = {}) =>
  ({ type, created_at: "2026-12-12T17:59:30.000Z", data: { email_id: "provider-fixture", ...data } })

describe("verifySvix", () => {
  it("accepts a valid signature among several entries and with or without the whsec_ prefix", () => {
    const request = signed(event("email.delivered"), { extra: "v1,bm90LXRoZS1zaWduYXR1cmU= v2,ignored" })
    expect(verifySvix(secret, request.headers, request.rawBody, now)).toBe(true)
    expect(verifySvix(key.toString("base64"), request.headers, request.rawBody, now)).toBe(true)
    expect(verifySvix(secret, Object.fromEntries(request.headers), request.rawBody, now)).toBe(true)
  })

  it("refuses a changed body, another key, missing headers and stale or future timestamps", () => {
    const request = signed(event("email.delivered"))
    expect(verifySvix(secret, request.headers, `${request.rawBody} `, now)).toBe(false)
    expect(verifySvix(`whsec_${Buffer.from("another-fictional-key").toString("base64")}`, request.headers, request.rawBody, now)).toBe(false)
    for (const name of ["svix-id", "svix-timestamp", "svix-signature"]) {
      const headers = new Headers(request.headers)
      headers.delete(name)
      expect(verifySvix(secret, headers, request.rawBody, now)).toBe(false)
    }
    expect(verifySvix(secret, request.headers, request.rawBody, now + 5 * 60_000)).toBe(true)
    expect(verifySvix(secret, request.headers, request.rawBody, now + 6 * 60_000)).toBe(false)
    expect(verifySvix(secret, request.headers, request.rawBody, now - 6 * 60_000)).toBe(false)
    expect(verifySvix("whsec_", request.headers, request.rawBody, now)).toBe(false)
  })
})

describe("handleResendWebhook", () => {
  it("answers 503 without a secret and 401 for a bad signature, without touching the database", async () => {
    const { db, calls } = fakeDb()
    expect((await handleResendWebhook(signed(event("email.delivered")), db, "on", null, origin)).status).toBe(503)
    const forged = signed(event("email.delivered"), { signingKey: Buffer.from("not-the-fictional-key") })
    expect(await handleResendWebhook(forged, db, "on", secret, origin)).toEqual({ status: 401, body: { ok: false, error: "invalid_signature" } })
    expect(calls.sentEmailByProvider).not.toHaveBeenCalled()
  })

  it("ignores event types it does not track", async () => {
    const { db, calls } = fakeDb()
    for (const type of ["email.sent", "domain.updated", "contact.created"]) {
      expect(await handleResendWebhook(signed(event(type)), db, "on", secret, origin)).toEqual({ status: 200, body: { ok: true, ignored: true } })
    }
    expect(calls.insertEmailEvent).not.toHaveBeenCalled()
  })

  it("records nothing while usage tracking is off", async () => {
    const { db, calls } = fakeDb()
    expect((await handleResendWebhook(signed(event("email.opened")), db, "off", secret, origin)).status).toBe(200)
    expect(calls.sentEmailByProvider).not.toHaveBeenCalled()
    expect(calls.insertEmailEvent).not.toHaveBeenCalled()
  })

  it("maps each tracked type and stores the matched ids with the webhook id and event time", async () => {
    const types = { "email.delivered": "delivered", "email.delivery_delayed": "delivery_delayed", "email.opened": "opened",
      "email.bounced": "bounced", "email.complained": "complained" } as const
    for (const [type, mapped] of Object.entries(types)) {
      const { db, inserted } = fakeDb()
      expect(await handleResendWebhook(signed(event(type)), db, "test", secret, origin)).toEqual({ status: 200, body: { ok: true, matched: true } })
      expect(inserted).toEqual([{ mode: "test", row: {
        type: mapped, ref, provider_id: "provider-fixture", club_id: "test-club", intent_key: "task-intent", recipient_id: null,
        task_id: "task 1", svix_id: "msg_fixture1", link_kind: null, occurred_at: "2026-12-12T17:59:30.000Z",
      } }])
    }
  })

  it("keeps only whether a click was on the task link, never the URL, address or browser", async () => {
    const click = (link: string) => event("email.clicked", { click: { link, ipAddress: "192.0.2.1", userAgent: "Fictional Browser", timestamp: "2026-12-12T17:59:45.000Z" } })
    const kinds: string[] = []
    for (const link of [`${origin}/?m=${ref}#/events?node=task+1`, "https://club.example.test.elsewhere.test/", "not a url"]) {
      const { db, inserted } = fakeDb()
      await handleResendWebhook(signed(click(link)), db, "on", secret, origin)
      const row = inserted[0].row
      kinds.push(String(row.link_kind))
      expect(row.occurred_at).toBe("2026-12-12T17:59:45.000Z")
      expect(JSON.stringify(row)).not.toMatch(/192\.0\.2\.1|Fictional Browser|elsewhere|events\?node/)
    }
    expect(kinds).toEqual(["task", "other", "other"])
    const { db, inserted } = fakeDb()
    await handleResendWebhook(signed(click(`${origin}/`)), db, "on", secret, null)
    expect(inserted[0].row.link_kind).toBe("other")
  })

  it("falls back to the ref tag in either tag shape and reports an unknown email as unmatched", async () => {
    for (const tags of [{ kind: "task_assigned", ref }, [{ name: "kind", value: "task_assigned" }, { name: "ref", value: ref }]]) {
      const { db, calls, inserted } = fakeDb({ byProvider: null, byRef: { ...sentRow, provider_id: null } })
      await handleResendWebhook(signed(event("email.delivered", { email_id: "provider-other", tags })), db, "on", secret, origin)
      expect(calls.sentEmailByRef).toHaveBeenCalledWith(ref)
      expect(inserted[0].row.provider_id).toBe("provider-other")
    }
    const invalidRef = fakeDb({ byProvider: null })
    expect(await handleResendWebhook(signed(event("email.delivered", { tags: { ref: "NOT-A-REF" } })), invalidRef.db, "on", secret, origin))
      .toEqual({ status: 200, body: { ok: true, matched: false } })
    expect(invalidRef.calls.sentEmailByRef).not.toHaveBeenCalled()
  })

  it("uses the arrival time when the event time is missing or invalid", async () => {
    const { db, inserted } = fakeDb()
    await handleResendWebhook(signed({ type: "email.opened", created_at: "yesterday", data: { email_id: "provider-fixture" } }), db, "on", secret, origin)
    expect(inserted[0].row.occurred_at).toBe(new Date(now).toISOString())
  })

  it("answers 200 for a duplicate delivery, 400 for a signed non-JSON body and a generic 500 on storage errors", async () => {
    expect((await handleResendWebhook(signed(event("email.opened")), fakeDb({ insert: "duplicate" }).db, "on", secret, origin)).body)
      .toEqual({ ok: true, matched: true, duplicate: true })
    expect((await handleResendWebhook(signed("not json"), fakeDb().db, "on", secret, origin)).status).toBe(400)
    expect(await handleResendWebhook(signed(event("email.opened")), fakeDb({ insert: new Error("Supabase REST 500 secret detail") }).db, "on", secret, origin))
      .toEqual({ status: 500, body: { ok: false, error: "server_error" } })
  })
})
