// @vitest-environment node
import { describe, expect, it, vi } from "vitest"
import { seedDemo } from "../data/seed"
import { mayManageHandover } from "../lib/handoverSteps"
import { applyForPerson, personalize } from "./core"
import { handleClub, type ClubDb } from "./handler"
import type { DemoState } from "../data/types"
import type { Action } from "../data/store"

const CLUB = "aaaaaaaa-0000-4000-8000-000000000001"
const CLUB_INVITE = "aaaaaaaa-0000-4000-8000-000000000002"
const NOW = Date.UTC(2026, 11, 12, 18)

function stateOf(): DemoState {
  const seed = seedDemo()
  return {
    ...seed,
    handoff: null,
    handoffRoles: [],
    roles: [
      { id: "lead", displayName: "President", fn: "president", holderId: "alex" },
      { id: "finance", displayName: "Finance", fn: "finance", holderId: "maya", reportsToId: "lead" },
      { id: "outreach", displayName: "Outreach", fn: "programs", holderId: "jordan", reportsToId: "lead" },
      { id: "outreach-peer", displayName: "Outreach officer", fn: "programs", holderId: null, reportsToId: "lead" },
      { id: "events", displayName: "Events", fn: "programs", holderId: null, reportsToId: "outreach" },
    ],
    people: seed.people.filter(p => ["alex", "maya", "jordan"].includes(p.id)).map(p => ({
      ...p, roleId: p.id === "alex" ? "lead" : p.id === "maya" ? "finance" : "outreach",
    })),
    org: {
      ...seed.org,
      workflowTeams: [{ id: "outreach-team", name: "Outreach", tone: 2, leadRoleId: "outreach" }],
      workflowRoleTeams: { outreach: "outreach-team", "outreach-peer": "outreach-team" },
    },
  }
}

const nominate = (roleId: string): Action => ({
  type: "handoffAction",
  action: { kind: "setIncoming", roleId, successor: { kind: "new", name: "Lena Test", email: "lena@sample-club.edu" } },
})

describe("hosted handover", () => {
  it("allows own, led-team and reporting roles and keeps the President role exclusive", () => {
    const s = stateOf()
    const state = { ...s, memberSnapshot: true as const, viewerId: "jordan" }
    expect(mayManageHandover(state, "outreach")).toBe(true)
    expect(mayManageHandover(state, "outreach-peer")).toBe(true)
    expect(mayManageHandover(state, "events")).toBe(true)
    expect(mayManageHandover(state, "finance")).toBe(false)
    expect(mayManageHandover(state, "lead")).toBe(false)
    expect(mayManageHandover({ ...state, viewerId: "alex" }, "lead")).toBe(true)
    expect(applyForPerson(s, "jordan", [nominate("lead"), nominate("finance")]).refused).toEqual([0, 1])
  })

  it("creates a server-owned token, limits its projection, and binds Undo to the saved nominee", () => {
    const s = stateOf()
    const named = applyForPerson(s, "jordan", [nominate("events")])
    const record = named.state.handoffRoles.find(h => h.roleId === "events")!
    expect(named.refused).toEqual([])
    expect(named.state.memberSnapshot).toBeUndefined()
    expect(record.inviteCode).toMatch(/^[0-9a-f-]{36}$/)
    expect(personalize(named.state, "jordan").handoffRoles[0].inviteCode).toBe(record.inviteCode)
    expect(personalize(named.state, "jordan", "alex").handoffRoles[0].inviteCode).toBeUndefined()
    expect(personalize(named.state, record.incomingId!).handoffRoles[0].inviteCode).toBeUndefined()
    expect(personalize(named.state, "maya").handoffRoles).toEqual([])
    const undo = (expectedIncomingId: string): Action => ({
      type: "handoffAction", action: { kind: "clearIncoming", roleId: "events", expectedIncomingId, expectedNominationVersion: record.nominationVersion },
    })
    expect(applyForPerson(named.state, "jordan", [undo("another")]).refused).toEqual([0])
    const cleared = applyForPerson(named.state, "jordan", [undo(record.incomingId!)])
    expect(cleared.state.handoffRoles[0]).toMatchObject({ incomingId: null })
    expect(cleared.state.handoffRoles[0].inviteCode).toBeUndefined()
    const renamed = applyForPerson(cleared.state, "jordan", [nominate("events")])
    expect(renamed.refused).toEqual([])
    expect(renamed.state.handoffRoles[0].inviteCode).not.toBe(record.inviteCode)
    expect(applyForPerson(renamed.state, "jordan", [undo(record.incomingId!)]).refused).toEqual([0])
  })

  it("Undo goes away once the new next officer's account joined: the manager sees only that they joined", () => {
    const named = applyForPerson(stateOf(), "jordan", [nominate("events")]).state
    const record = named.handoffRoles[0]
    expect(personalize(named, "jordan").handoffRoles[0].incomingJoined).toBeUndefined()
    // The join stores the confirmed account address on the person (syncVerifiedAccountEmail).
    const joined = { ...named, people: named.people.map(p => p.id === record.incomingId ? { ...p, accountEmail: "lena@sample-club.edu", accountSetup: "member" as const } : p) }
    const view = personalize(joined, "jordan")
    expect(view.handoffRoles[0].incomingJoined).toBe(true)
    expect(view.people.find(p => p.id === record.incomingId)?.accountEmail).toBeUndefined()
    expect(personalize(joined, "maya").handoffRoles).toEqual([])
    const undo: Action = { type: "handoffAction", action: { kind: "clearIncoming", roleId: "events", expectedIncomingId: record.incomingId!, expectedNominationVersion: record.nominationVersion } }
    expect(applyForPerson(joined, "jordan", [undo]).refused).toEqual([0])
    expect(applyForPerson(named, "jordan", [undo]).refused).toEqual([])
  })

  it("only shares the targeted seat for its own link and sends using saved server fields", async () => {
    const named = applyForPerson(stateOf(), "jordan", [nominate("events")]).state
    const { roleId, incomingId, inviteCode } = named.handoffRoles[0]
    const row = { id: CLUB, name: "Fixture Club", invite_code: CLUB_INVITE, state: named, version: 8, timezone: "America/Phoenix" }
    const sendHandoverMail = vi.fn(async (): Promise<"accepted"> => "accepted")
    const db = {
      userFromToken: async (token: string) => ({ id: token, email: null }),
      membership: async (userId: string) => ({ club_id: CLUB, person_id: userId, is_admin: false }),
      loadClub: async () => row,
      clubByInvite: async (invite: string) => invite === CLUB_INVITE ? row : null,
      handoverInviteSeat: async (invite: string) => invite === inviteCode
        ? { clubId: CLUB, club: row.name, name: "Lena Test", role: "Events", personId: incomingId! } : null,
      seatHolders: async () => [],
      sendHandoverMail,
    } as unknown as ClubDb
    const lookup = (invite: string) => handleClub({ op: "seats", token: null, now: NOW, query: new URLSearchParams({ invite }) }, db)
    const generic = await lookup(CLUB_INVITE)
    expect(JSON.stringify(generic.body)).not.toContain(incomingId!)
    expect((await lookup(inviteCode!)).body).toEqual({ ok: true, club: row.name, seats: [{ personId: incomingId, name: "Lena Test", role: "Events" }] })
    const send = (token: string) => handleClub({
      op: "handover_invite", token, now: NOW, body: { clubId: CLUB, roleId, personId: incomingId, address: "changed@example.org" },
    }, db)
    expect((await send("maya")).status).toBe(403)
    expect(sendHandoverMail).not.toHaveBeenCalled()
    expect((await send("jordan")).body).toEqual({ ok: true, outcome: "accepted" })
    expect(sendHandoverMail).toHaveBeenCalledWith(expect.objectContaining({ address: "lena@sample-club.edu", invite: inviteCode, version: 8 }))
  })

  it("joins through the club's own invite with the hosted join_club, only for the nominee's confirmed address", async () => {
    const named = applyForPerson(stateOf(), "jordan", [nominate("events")]).state
    const { incomingId, inviteCode } = named.handoffRoles[0]
    const row = { id: CLUB, name: "Fixture Club", invite_code: CLUB_INVITE, state: named, version: 8, timezone: "America/Phoenix" }
    const joinClub = vi.fn(async (_user: string, _invite: string, _person: string) => "joined" as const)
    let member: { club_id: string; person_id: string; is_admin: boolean } | null = null
    const db = {
      userFromToken: async (token: string) => ({ id: token, email: token, verifiedEmail: token === "lena" ? "Lena@sample-club.edu" : "other@sample-club.edu" }),
      memberships: async () => [],
      membership: async () => member,
      loadClub: async () => row,
      saveClub: async () => true,
      clubByInvite: async (invite: string) => invite === CLUB_INVITE ? row : null,
      // The adapter's fallback answer while handover_invite_seat is missing (supabase.mts).
      handoverInviteSeat: async (invite: string) => invite === inviteCode ? {
        clubId: CLUB, club: row.name, name: "Lena Test", role: "Events", personId: incomingId!, joinInvite: CLUB_INVITE, address: "lena@sample-club.edu",
      } : null,
      seatHolders: async () => [],
      joinClub: async (...args: [string, string, string]) => {
        member = { club_id: CLUB, person_id: incomingId!, is_admin: false }
        return joinClub(...args)
      },
    } as unknown as ClubDb
    const join = (token: string) => handleClub({ op: "join", token, now: NOW, body: { invite: inviteCode, person: incomingId } }, db)
    expect((await join("other")).status).toBe(400)
    expect(joinClub).not.toHaveBeenCalled()
    await join("lena")
    expect(joinClub).toHaveBeenCalledWith("lena", CLUB_INVITE, incomingId)
  })
})
