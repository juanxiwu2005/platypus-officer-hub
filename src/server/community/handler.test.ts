// @vitest-environment node
import { describe, expect, it } from "vitest"
import { seedDemo } from "../../data/seed"
import { changePlaybook } from "../../data/playbook"
import type { ClubRow } from "../handler"
import type { DemoState } from "../../data/types"
import { handleCommunity, type CommunityDb, type StoredCommunityEntry } from "./handler"
import type { CommunityOverview } from "./contract"

const clubId = "10101010-1010-4010-8010-101010101010"
const otherClub = "30303030-3030-4030-8030-303030303030"
const now = Date.UTC(2026, 11, 12, 18)
const tokenToSeat: Record<string, [string, string]> = {
  "president-account": [clubId, "alex"], "member-account": [clubId, "jordan"], "other-president": [otherClub, "alex"],
}

/** A club whose President added one question with an answer marked for the community. */
function withSubmission(state: DemoState, text = "Book the room before you post the sign-up link."): DemoState {
  let s = { ...state, viewerId: "alex" }
  s = changePlaybook(s, { kind: "addQuestion", id: "q-new", text: "When should we book a room for a workshop?", category: "venues", roleIds: "all" })
  s = changePlaybook(s, { kind: "addAnswer", id: "a-new", questionId: "q-new", answerKind: "experience", text, submit: true })
  return s
}

function database(state: DemoState = withSubmission(seedDemo(undefined, "v2"))) {
  const rows: StoredCommunityEntry[] = []
  const clubs: Record<string, ClubRow> = {
    [clubId]: { id: clubId, name: "Fictional Club", invite_code: "a", state, version: 1, timezone: "America/Phoenix" },
    [otherClub]: { id: otherClub, name: "Other Fictional Club", invite_code: "b", state: seedDemo(undefined, "v2"), version: 1, timezone: "America/Phoenix" },
  }
  const db: CommunityDb = {
    club: {
      async userFromToken(token) { return { id: token, email: null } },
      async membership(actor, club) {
        const seat = tokenToSeat[actor]
        return seat && seat[0] === club ? { club_id: club, person_id: seat[1], is_admin: false } : null
      },
      async loadClub(club) { return clubs[club] ? structuredClone(clubs[club]) : null },
    },
    async isAdmin(user) { return user === "member-account" },
    async approved() { return rows.filter(r => r.status === "approved") },
    async pending() { return rows.filter(r => r.status === "pending") },
    async clubEntries(club) { return rows.filter(r => r.club_id === club) },
    async counts(club) { return { pending: rows.filter(r => r.club_id === club && r.status === "pending").length, recent: rows.filter(r => r.club_id === club).length } },
    async insert(entry) {
      if (rows.some(r => r.club_id === entry.club_id && r.answer_id === entry.answer_id)) return "exists"
      rows.push({ ...entry, id: `40404040-4040-4040-8040-40404040404${rows.length}`, status: "pending", created_at: new Date(now).toISOString(), reviewed_at: null })
      return "ok"
    },
    async review(id, status, _admin, at) {
      const row = rows.find(r => r.id === id && r.status === "pending")
      if (!row) return false
      row.status = status
      row.reviewed_at = at
      return true
    },
  }
  const get = (token: string | null, club = clubId) => handleCommunity({ method: "GET", token, query: new URLSearchParams({ club }), now }, db)
  const post = (token: string | null, body: object) => handleCommunity({ method: "POST", token, body, now }, db)
  return { rows, get, post }
}

describe("Playbook community library API", () => {
  it("lets the President submit a saved answer once, with the text the club stored", async () => {
    const { rows, post, get } = database()
    const first = await post("president-account", { op: "submit", clubId, answerId: "a-new" })
    expect(first).toMatchObject({ status: 200, body: { ok: true, status: "pending", repeated: false } })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ category: "venues", question: "When should we book a room for a workshop?", answer: "Book the room before you post the sign-up link.", club_name: "Fictional Club" })
    expect((await post("president-account", { op: "submit", clubId, answerId: "a-new" })).body).toMatchObject({ repeated: true })
    expect(rows).toHaveLength(1)
    const overview = (await get("president-account")).body as CommunityOverview
    expect(overview).toMatchObject({ ok: true, admin: false, entries: [], mine: [{ answerId: "a-new", status: "pending" }] })
    expect(overview.review).toBeUndefined()
  })

  it("refuses submissions from anyone but the President, and answers that were not marked", async () => {
    const { rows, post } = database()
    expect((await post("member-account", { op: "submit", clubId, answerId: "a-new" })).status).toBe(403)
    expect((await post(null, { op: "submit", clubId, answerId: "a-new" })).status).toBe(401)
    expect((await post("other-president", { op: "submit", clubId, answerId: "a-new" })).status).toBe(403)
    const unmarked = database(changePlaybook({ ...seedDemo(undefined, "v2"), viewerId: "alex" },
      { kind: "addQuestion", id: "q-new", text: "When should we book a room?", category: "venues", roleIds: "all" }))
    expect((await unmarked.post("president-account", { op: "submit", clubId, answerId: "missing" })).status).toBe(404)
    expect(rows).toHaveLength(0)
  })

  it("masks contact details before the answer leaves the club", async () => {
    const { rows, post } = database(withSubmission(seedDemo(undefined, "v2"), "Email the venue desk at desk@example.edu a week before."))
    await post("president-account", { op: "submit", clubId, answerId: "a-new" })
    expect(rows[0].answer).toContain("[contact redacted]")
    expect(rows[0].answer).not.toContain("example.edu")
  })

  it("shows the review list to an admin only, and approved entries to every club without the club's name", async () => {
    const { rows, post, get } = database()
    await post("president-account", { op: "submit", clubId, answerId: "a-new" })
    const admin = (await get("member-account")).body as CommunityOverview
    expect(admin.admin).toBe(true)
    expect(admin.review).toEqual([expect.objectContaining({ clubName: "Fictional Club", question: "When should we book a room for a workshop?" })])
    expect((await post("president-account", { op: "review", clubId, id: rows[0].id, decision: "approve" })).status).toBe(403)
    expect((await post("member-account", { op: "review", clubId, id: rows[0].id, decision: "approve" })).body).toMatchObject({ ok: true, status: "approved" })
    expect((await post("member-account", { op: "review", clubId, id: rows[0].id, decision: "decline" })).status).toBe(409)
    const other = (await get("other-president", otherClub)).body as CommunityOverview
    expect(other.entries).toEqual([{ id: rows[0].id, category: "venues", question: "When should we book a room for a workshop?",
      answer: "Book the room before you post the sign-up link.", approvedOn: "2026-12-12" }])
    expect(JSON.stringify(other)).not.toContain("Fictional Club")
    expect(other.mine).toEqual([])
  })

  it("refuses a club that has many submissions waiting", async () => {
    const { rows, post } = database()
    for (let i = 0; i < 20; i++) rows.push({ ...rows[0], id: `x${i}`, club_id: clubId, answer_id: `old-${i}`, status: "pending" } as StoredCommunityEntry)
    expect((await post("president-account", { op: "submit", clubId, answerId: "a-new" })).status).toBe(429)
  })
})
