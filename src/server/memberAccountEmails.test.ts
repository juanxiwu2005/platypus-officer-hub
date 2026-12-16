// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest"
import { memberAccountEmails } from "../../netlify/lib/supabase.mts"

const db = { url: "https://fictional.supabase.co", key: "sb_secret_fixture" }
const seats = Array.from({ length: 20 }, (_, n) => ({ user_id: `user-${n}`, person_id: `p-${n}` }))

afterEach(() => { vi.unstubAllGlobals() })

describe("member account emails for the club backup", () => {
  it("stops at the shared deadline when the account system is slow, leaving the unread seats out", async () => {
    let reads = 0
    vi.stubGlobal("fetch", vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input)
      if (url.includes("/rest/v1/club_members")) return Response.json(seats)
      reads++
      // Never answers on its own: only the abort ends it.
      return new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)))
    }))

    const started = Date.now()
    const emails = await memberAccountEmails(db, "club-1", undefined, 50)

    expect(Date.now() - started).toBeLessThan(2_000)
    expect(reads).toBe(8)
    expect([...emails.values()].every(v => v === null)).toBe(true)
    expect(emails.has("p-19")).toBe(false)
  })

  it("reads every seat when the account system answers", async () => {
    vi.stubGlobal("fetch", vi.fn<typeof fetch>(async input => {
      const url = String(input)
      if (url.includes("/rest/v1/club_members")) return Response.json(seats)
      return Response.json({ email: `${url.split("/").pop()}@example.test` })
    }))

    const emails = await memberAccountEmails(db, "club-1")

    expect(emails.size).toBe(20)
    expect(emails.get("p-19")).toBe("user-19@example.test")
  })
})
