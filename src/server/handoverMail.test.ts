// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest"
import { sendHandoverInvitation } from "../../netlify/lib/handoverMail.mts"
import type { HandoverMailRequest } from "./handler.ts"

const db = { url: "https://fictional.supabase.co", key: "sb_secret_fixture" }
const mail = { key: "re_fixture", from: "Platypus <officers@example.test>", origin: "https://club.example.test" }
const request: HandoverMailRequest = {
  clubId: "00000000-0000-4000-8000-000000000001", version: 3, userId: "user-1", actorId: "president", invite: "00000000-0000-4000-8000-000000000002",
  personId: "incoming", address: "incoming@example.test", club: "Test Club", person: "Riley", position: "Treasurer", date: "2026-12-13", isTest: false,
}

/** A database without migration 20261213015000: the reserve RPC is missing (PGRST202) and the seat is still open. */
function databaseWithoutOutbox() {
  const paths: string[] = []
  vi.stubGlobal("fetch", vi.fn<typeof fetch>(async input => {
    const path = String(input).replace(`${db.url}/rest/v1/`, "")
    paths.push(path)
    if (path === "rpc/reserve_handover_invite_mail") return Response.json({ code: "PGRST202" }, { status: 404 })
    if (path.startsWith("club_members?")) return Response.json([])
    throw new Error("Unexpected database request")
  }))
  return paths
}

afterEach(() => vi.unstubAllGlobals())

describe("handover invitation without the outbox migration", () => {
  it("sends nothing outside Preview test mode, so the page falls back to its draft", async () => {
    const paths = databaseWithoutOutbox()
    const send = vi.fn<typeof fetch>(async () => Response.json({ id: "provider-fixture" }))
    expect(await sendHandoverInvitation(db, mail, request, send)).toBe("not_allowed")
    expect(send).not.toHaveBeenCalled()
    expect(paths).toEqual(["rpc/reserve_handover_invite_mail"])
  })

  it("still sends to an address on the Preview allowlist", async () => {
    databaseWithoutOutbox()
    const send = vi.fn<typeof fetch>(async (_url, options) => {
      expect(JSON.parse(String(options?.body)).to).toEqual([request.address])
      return Response.json({ id: "provider-fixture" })
    })
    expect(await sendHandoverInvitation(db, { ...mail, allowlist: [request.address] }, request, send)).toBe("accepted")
    expect(send).toHaveBeenCalledTimes(1)
  })

  it("refuses an address that is not on the allowlist before touching the database", async () => {
    const paths = databaseWithoutOutbox()
    const send = vi.fn<typeof fetch>(async () => Response.json({ id: "provider-fixture" }))
    expect(await sendHandoverInvitation(db, { ...mail, allowlist: ["someone-else@example.test"] }, request, send)).toBe("not_allowed")
    expect(send).not.toHaveBeenCalled()
    expect(paths).toEqual([])
  })
})
