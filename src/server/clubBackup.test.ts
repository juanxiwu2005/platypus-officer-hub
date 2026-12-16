// @vitest-environment node
import { expect, it, vi } from "vitest"
import { seedDemo } from "../data/seed"
import type { DemoState } from "../data/types"
import { CLUB_BACKUP_PAGE_SIZE, handleClubBackup, type BackupAuditRow } from "./clubBackup"

/** Lets one test see the club as a later day would show it; every other test reads the club through the real catch-up. */
const today = vi.hoisted(() => ({ shift: null as ((state: DemoState) => DemoState) | null }))
vi.mock("./core", async original => {
  const real = await original<typeof import("./core")>()
  return { ...real, catchUpToday: (state: DemoState, date: string) => today.shift ? today.shift(state) : real.catchUpToday(state, date) }
})

const club = "00000000-0000-4000-8000-000000000024"
const now = Date.parse("2026-12-12T20:00:00.000Z")
const through = new Date(now).toISOString()

function fixture(personId = "alex", prepare: (state: DemoState) => void = () => {}) {
  const state = seedDemo()
  prepare(state)
  state.org.inviteCode = "club-invite-secret"
  state.people[0].calendarLink = "personal-calendar-secret"
  state.people[1].expectations = "private-member-preference"
  const member = { club_id: club, person_id: personId, is_admin: true }
  const row = { id: club, state, version: 7, name: state.org.name, invite_code: state.org.inviteCode, timezone: "America/Phoenix" }
  return {
    userFromToken: async () => ({ id: "fictional-user", email: null }),
    membership: async () => member,
    loadClub: async () => row,
    memberClubVersion: async () => ({ ...member, club: { ...row, today: state.today } }),
    state,
  }
}

it("exports a shared snapshot for the actual President and excludes private fields", async () => {
  const query = new URLSearchParams({ club })
  const db = fixture()
  const audit = async () => []
  const result = await handleClubBackup("test-token", query, db, audit, now)
  expect(result.status).toBe(200)
  expect(result.body).toMatchObject({ version: 7, through, contents: { directory: expect.any(Array), tasks: expect.any(Array), workflows: expect.any(Object) } })
  const serialized = JSON.stringify(result.body)
  for (const secret of ["club-invite-secret", "personal-calendar-secret", "private-member-preference"]) expect(serialized).not.toContain(secret)
  expect((await handleClubBackup(null, query, db, audit, now)).status).toBe(401)
  expect((await handleClubBackup("test-token", query, fixture("maya"), audit, now)).status).toBe(403)
  query.set("actAs", "alex")
  expect((await handleClubBackup("test-token", query, db, audit, now)).status).toBe(400)
})

it("pages change history and refuses a stale revision before serving it", async () => {
  const db = fixture()
  const query = new URLSearchParams({ club, op: "audit", through, version: "7" })
  const entries: BackupAuditRow[] = Array.from({ length: CLUB_BACKUP_PAGE_SIZE + 1 }, (_, idx) => ({
    id: String(idx), created_at: through, person_id: "alex", kind: "actions_saved", detail: { from: 6, to: 7, actions: ["updateNode"], extra: "audit-secret" },
  }))
  const result = await handleClubBackup("test-token", query, db, async () => entries, now)
  expect(result.body).toMatchObject({ records: expect.any(Array), next: { at: through, id: String(CLUB_BACKUP_PAGE_SIZE - 1) } })
  expect(JSON.stringify(result.body)).not.toContain("audit-secret")
  const changed = { ...db, memberClubVersion: async () => {
    const check = await db.memberClubVersion()
    return { ...check, club: { ...check.club, version: 8 } }
  } }
  expect((await handleClubBackup("test-token", query, changed, async () => entries, now)).status).toBe(409)
})

it("leaves out calendar links and the signatures of signed links, and keeps the change history's test-mode notes", async () => {
  const grant = "11111111-2222-4333-8444-555555555555"
  const signature = "ab".repeat(32)
  const db = fixture("alex", state => {
    state.org.workspace.calendarUrl = "https://calendar.example.test/club-calendar-secret.ics"
    state.events[0].name = `Kickoff https://platypus.example.test/#/events?access=${grant}.${signature}`
  })
  const snapshot = await handleClubBackup("test-token", new URLSearchParams({ club }), db, async () => [], now)
  const encoded = JSON.stringify(snapshot.body)
  expect(encoded).not.toContain("club-calendar-secret")
  expect(encoded).not.toContain(signature)
  expect(encoded).toContain(`access=${grant}.[omitted]`)
  expect(encoded).not.toContain("changeSets")

  const rows: BackupAuditRow[] = [{ id: "a", created_at: through, person_id: "alex", kind: "test_clock", detail: { from: 6, to: 7, date: "2026-12-20", acting_as: "maya" } }]
  const page = await handleClubBackup("test-token", new URLSearchParams({ club, op: "audit", through, version: "7" }), db, async () => rows, now)
  expect(page.body).toMatchObject({ records: [{ kind: "test_clock", fromVersion: 6, toVersion: 7, clubDate: "2026-12-20", actingAs: "maya" }] })
})

it("adds each seat's sign-in email, reading Supabase Auth only for seats the club has not recorded", async () => {
  const db = fixture("alex", state => { state.people[0].accountEmail = "recorded@example.test" })
  const asked: string[][] = []
  const lookup = async (_club: string, seats: ReadonlySet<string>) => {
    asked.push([...seats])
    return new Map([...seats].map(seat => [seat, seat === "maya" ? "maya-account@example.test" : null]))
  }
  const result = await handleClubBackup("test-token", new URLSearchParams({ club }), db, async () => [], now, lookup)
  const people = (result.body as { contents: { directory: { id: string; accountEmail: string | null }[] } }).contents.directory
  const first = db.state.people[0].id
  expect(asked[0]).not.toContain(first)
  expect(people.find(person => person.id === first)?.accountEmail).toBe("recorded@example.test")
  expect(people.find(person => person.id === "maya")?.accountEmail).toBe("maya-account@example.test")
  // A lookup that fails leaves the backup without the extra addresses rather than failing it.
  const failed = await handleClubBackup("test-token", new URLSearchParams({ club }), db, async () => [], now, async () => { throw new Error("Auth down") })
  expect(failed.status).toBe(200)
})

it("checks the President on the club as of today", async () => {
  const query = new URLSearchParams({ club })
  const db = fixture("alex")
  // As of today the presidency has passed to another seat (a handover that took effect since the last save).
  today.shift = state => ({ ...state, people: state.people.map(person => person.id === "alex" ? { ...person, leftOn: state.today } : person),
    roleTerms: state.roleTerms, roles: state.roles.map(role => role.fn === "president" ? { ...role, holderId: "maya" } : role) } as DemoState)
  try {
    expect((await handleClubBackup("test-token", query, db, async () => [], now)).status).toBe(403)
  } finally { today.shift = null }
  expect((await handleClubBackup("test-token", query, db, async () => [], now)).status).toBe(200)
})
