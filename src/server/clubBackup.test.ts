// @vitest-environment node
import { expect, it } from "vitest"
import { seedDemo } from "../data/seed"
import { CLUB_BACKUP_PAGE_SIZE, handleClubBackup, type BackupAuditRow } from "./clubBackup"

const club = "00000000-0000-4000-8000-000000000024"
const now = Date.parse("2026-12-12T20:00:00.000Z")
const through = new Date(now).toISOString()

function fixture(personId = "alex") {
  const state = seedDemo()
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
