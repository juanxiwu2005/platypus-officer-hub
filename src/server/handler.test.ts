// @vitest-environment node
import { createHash } from "node:crypto"
import { describe, expect, it, vi } from "vitest"
import { seedDemo } from "../data/seed"
import { getWorkflowTemplate, instantiateWorkflowTemplate, STANDARD_WORKFLOW_TEMPLATE_ID, workflowDraftHead } from "../data/workflowTemplates"
import { createDisplayMilestoneGraph } from "../engine/workflowMilestones"
import { isAsuStep } from "../engine/workflowPolicy"
import { clubDraft, type ClubDraft } from "../data/settings"
import { blankPerson, demoEmail, DUTY_TEMPLATES } from "../data/structure"
import { reducer, type Action } from "../data/store"
import { planReminderDigests, prepareReminderDigest } from "../reminders/digest"
import { reminderBatchContext } from "../reminders/deliveryContracts"
import { stableJson } from "../lib/sameJson"
import type { PersonalTaskExportPage } from "../taskDetails/personalExportContracts"
import type { DemoState, Role, RoleFunction } from "../data/types"
import type { ActionsResponse, BootstrapResponse, ClubSnapshot, LoadResponse, MeResponse, TestToolResponse } from "./contract"
import { arizonaToday, catchUpToday, dateIn, newClub } from "./core"
import { handleTaskFile, type TaskFileRow, type TaskFilesDb } from "./taskFiles"
import { CLUB_HISTORY_PAGE, type ClubExportRecords, type ClubExportResponse, type ClubHistoryPage } from "./clubExportContracts"
import { readClubBackup } from "../data/clubBackup"
import { handleClub, SAVE_ATTEMPTS, type AuditNote, type ClubDb, type ClubOp, type ClubRow, type CreateOutcome, type JoinOutcome, type MemberRow, type TestAuditNote } from "./handler"

// Server migration step 1 (docs/server-migration/PLAN.md): the club API with an in-memory database.
const INVITE = "12345678-1234-1234-1234-123456789abc"
const NOW = Date.UTC(2026, 11, 3, 18) // 2026-12-03, 11:00 in Arizona
const TODAY = "2026-12-03"

function draft(s: DemoState, prefix = "c"): ClubDraft {
  const rows: [string, string, RoleFunction, string | null][] = [
    [`${prefix}-pres`, "President", "president", "Avery Quinn"],
    [`${prefix}-vpf`, "Vice President of Finance", "finance", "Casey Ito"],
    [`${prefix}-doe`, "Director of Events", "programs", "Emery Shah"],
    [`${prefix}-adv`, "Faculty Advisor", "advisor", null],
  ]
  const roles: Role[] = rows.map(([id, displayName, fn, who], i) => ({ id, displayName, fn, holderId: who ? `p-${id}` : null, reportsToId: i ? `${prefix}-pres` : null, duties: DUTY_TEMPLATES[fn] }))
  const people = rows.filter(([, , , who]) => who).map(([id, , , who]) => ({ ...blankPerson(`p-${id}`, id, who!), email: demoEmail(who!) }))
  return { name: "Fictional Robotics Guild", mission: "Build and race small robots together.", goals: [], roles, people, workspace: s.org.workspace }
}
const setup = (): Extract<Action, { type: "completeSetup" }> => ({ type: "completeSetup", draft: draft(seedDemo(undefined, "v2")), event: null, date: "", inviteCode: INVITE, reminderMode: "auto_email" })

/**
 * Supabase stand-in: clubs, memberships, tokens; `loseRaces` makes the next N compare-and-swap writes find a newer version.
 * It enforces one club per account as the database does (unique index on club_members.user_id, create_club and join_club).
 */
class FakeDb implements ClubDb {
  taskFiles?: TaskFilesDb
  assignmentEmail?: boolean
  taskFileUploads?: boolean
  clubs = new Map<string, ClubRow>()
  audits: { clubId: string; note: AuditNote | TestAuditNote }[] = []
  backups: { clubId: string; version: number; state: DemoState; name: string }[] = []
  members: (MemberRow & { user_id: string })[] = []
  loseRaces = 0
  writes = 0
  async userFromToken(token: string) { return token.startsWith("t-") ? { id: token.slice(2), email: `${token.slice(2)}@example.test` } : null }
  async memberships(userId: string) { return this.members.filter(m => m.user_id === userId).map(m => ({ ...m, name: this.clubs.get(m.club_id)!.name })) }
  async membership(userId: string, clubId: string) { return this.members.find(m => m.user_id === userId && m.club_id === clubId) ?? null }
  async loadClub(clubId: string) { const row = this.clubs.get(clubId); return row ? structuredClone(row) : null }
  async clubByInvite(invite: string) { return [...this.clubs.values()].find(c => c.invite_code === invite) ?? null }
  async saveClub(clubId: string, fromVersion: number, state: DemoState, name: string, audit: AuditNote) {
    const row = this.clubs.get(clubId)!
    if (this.loseRaces > 0) { this.loseRaces--; row.version++; return false }
    if (row.version !== fromVersion) return false
    if (audit.attachmentIds?.length) {
      const pending = await this.taskFiles?.load(clubId, audit.attachmentIds)
      if (!pending || pending.length !== audit.attachmentIds.length || pending.some(file => file.status !== "ready")) return false
      for (const file of pending) file.status = "attached"
    }
    this.writes++
    this.audits.push({ clubId, note: audit })
    this.clubs.set(clubId, { ...row, state: structuredClone(state), name, version: fromVersion + 1 })
    return true
  }
  async createClub(userId: string, name: string, invite: string, personId: string, state: DemoState): Promise<CreateOutcome> {
    if (this.members.some(m => m.user_id === userId)) return { outcome: "already_in_other_club" }
    const id = "aaaaaaaa-0000-4000-8000-00000000000" + (this.clubs.size + 1)
    this.clubs.set(id, { id, name, invite_code: invite, state: structuredClone(state), version: 1, timezone: "America/Phoenix" })
    this.members.push({ club_id: id, user_id: userId, person_id: personId, is_admin: true })
    return { outcome: "created", clubId: id }
  }
  async joinClub(userId: string, invite: string, personId: string): Promise<JoinOutcome> {
    const club = await this.clubByInvite(invite)
    if (!club) return "invalid"
    if (this.members.some(m => m.club_id === club.id && m.user_id === userId)) return "already_member"
    if (this.members.some(m => m.user_id === userId)) return "already_in_other_club"
    if (this.members.some(m => m.club_id === club.id && m.person_id === personId)) return "seat_taken"
    this.members.push({ club_id: club.id, user_id: userId, person_id: personId, is_admin: false })
    return "joined"
  }
  async seatHolders(clubId: string) { return this.members.filter(m => m.club_id === clubId).map(m => m.person_id) }
  /** As save_club_test_change: only a test club; the stored copy goes to `backups` and the audit row is written with the change. */
  async saveTestChange(clubId: string, fromVersion: number, state: DemoState, name: string, audit: TestAuditNote) {
    const row = this.clubs.get(clubId)!
    if (this.loseRaces > 0) { this.loseRaces--; row.version++; return false }
    if (row.version !== fromVersion) return false
    if (!row.is_test) throw new Error("not a test club")
    this.writes++
    this.backups.push({ clubId, version: row.version, state: structuredClone(row.state), name: row.name })
    this.audits.push({ clubId, note: audit })
    this.clubs.set(clubId, { ...row, state: structuredClone(state), name, version: fromVersion + 1 })
    return true
  }
}

const call = (db: ClubDb, op: ClubOp, token: string | null, body?: unknown, query?: Record<string, string>, now = NOW, testViewAs?: boolean, testTools?: boolean) => {
  if (op === "actions" && db instanceof FakeDb && body && typeof body === "object" && "clubId" in body && !("expectedPersonId" in body)) {
    const { clubId } = body
    const member = db.members.find(row => row.club_id === clubId && row.user_id === token?.slice(2))
    body = { ...body, expectedPersonId: member?.person_id }
  }
  return handleClub({ op, token, body, query: new URLSearchParams(query), now, testViewAs, testTools }, db)
}

async function withClub() {
  const db = new FakeDb()
  const created = await call(db, "create", "t-pres", { action: setup() })
  const clubId = (created.body as { snapshot: ClubSnapshot }).snapshot.clubId
  return { db, clubId, created }
}

describe("on-demand shared submission history", () => {
  it("keeps current records in the snapshot and delivers older notes and files in scoped pages", async () => {
    const { db, clubId } = await withClub()
    const row = db.clubs.get(clubId)!
    const node = { ...seedDemo().nodes[0], id: "history-task", ownerId: "p-c-doe" }
    const file = { id: "evidence", name: "history.txt", size: 1, dataUrl: "data:application/octet-stream;base64,YQ==" }
    const submissions = Array.from({ length: 12 }, (_, i) => ({
      id: `submission-${i + 1}`, authorId: i === 2 ? "p-c-pres" : "p-c-doe", details: `Synthetic note ${i + 1}. ${"x".repeat(1000)}`,
      savedOn: TODAY, ownerVersion: 0, attachmentIds: i === 0 ? [file.id] : [],
    }))
    const taskWork = { version: 1 as const, revision: 12, drafts: [], submissions, files: [file] }
    row.state = { ...row.state, nodes: [{ ...node, taskWork }] }
    const boot = (await call(db, "bootstrap", "t-pres")).body as { snapshot: ClubSnapshot }
    expect(boot.snapshot.accountId).toBe("pres")
    const compact = boot.snapshot.state.nodes[0]
    expect(compact).toMatchObject({ priorSubmissionCount: 11, taskWork: { revision: 12, files: [] } })
    expect(compact.taskWork!.submissions.map(entry => entry.id)).toEqual(["submission-12"])
    expect(JSON.stringify(compact).length).toBeLessThan(JSON.stringify(node).length + JSON.stringify(taskWork).length / 2)
    expect(db.clubs.get(clubId)!.state.nodes[0].taskWork!.submissions).toHaveLength(12)

    const query = { club: clubId, node: node.id, revision: "12", scope: boot.snapshot.state.memberReadScope! }
    const first = (await call(db, "task_submissions", "t-pres", undefined, query)).body as { next: string; entries: typeof submissions }
    expect(first.entries.map(entry => entry.id)).toEqual([11, 10, 9, 8, 7, 6, 5, 4].map(i => `submission-${i}`))
    expect(first.next).toBe("submission-4")
    const older = await call(db, "task_submissions", "t-pres", undefined, { ...query, after: first.next })
    expect(older.body).toMatchObject({ next: null, entries: [{ id: "submission-3" }, { id: "submission-2" }, { id: "submission-1", files: [{ id: file.id, name: file.name }] }] })
    expect(JSON.stringify(older.body)).not.toContain("data:application")
    expect((await call(db, "task_submissions", "t-pres", undefined, { ...query, submission: "submission-1", file: file.id })).body).toEqual({ ok: true, file })
    expect((await call(db, "task_submissions", "t-pres", undefined, { ...query, submission: "submission-2", file: file.id })).status).toBe(400)
    expect((await call(db, "task_submissions", "t-stranger", undefined, query)).status).toBe(403)

    // Regular writes and the club's ordinary version do not invalidate the authorization stamp.
    row.version++
    row.state = { ...row.state, org: { ...row.state.org, mission: "Updated public mission" } }
    expect((await call(db, "task_submissions", "t-pres", undefined, { ...query, after: first.next })).status).toBe(200)
    row.state = { ...row.state, people: row.state.people.map(p => p.id === "p-c-pres" ? { ...p, leftOn: TODAY } : p) }
    expect((await call(db, "task_submissions", "t-pres", undefined, query)).body).toMatchObject({ reason: "history_changed" })
    const former = (await call(db, "bootstrap", "t-pres")).body as { snapshot: ClubSnapshot }
    expect(former.snapshot.state.nodes[0].taskWork!.submissions.map(entry => entry.id)).toEqual(["submission-3"])
    expect((await call(db, "task_submissions", "t-pres", undefined, { ...query, revision: "1", scope: former.snapshot.state.memberReadScope! })).body).toEqual({ ok: true, entries: [], next: null })
  })

  it("matches an incoming or former seat's current snapshot and private evidence scope", async () => {
    const { db, clubId } = await withClub()
    await call(db, "join", "t-owner", { invite: INVITE, person: "p-c-doe" })
    const row = db.clubs.get(clubId)!
    row.is_test = true
    const evidence = ["older", "departure", "later", "peer"].map(id => ({
      id, name: `${id}.txt`, size: 1, dataUrl: "data:application/octet-stream;base64,YQ==",
    }))
    const submissions = evidence.map((file, index) => ({
      id: `submission-${file.id}`, authorId: file.id === "peer" ? "p-c-pres" : "p-c-doe",
      details: file.name, savedOn: `2026-12-0${index + 1}`, ownerVersion: 0, attachmentIds: [file.id],
    }))
    const taskWork = { version: 1 as const, revision: 20, drafts: [], submissions, files: evidence }
    const node = { ...seedDemo().nodes[0], id: "open-results", ownerId: "p-c-doe", status: "accepted" as const, taskWork }
    const done = { ...node, id: "closed-results", status: "done" as const }
    row.state = { ...row.state, nodes: [node, done], people: row.state.people.map(p => p.id === "p-c-doe" ? { ...p, incomingFor: p.roleId } : p) }

    const incoming = (await call(db, "bootstrap", "t-owner")).body as { snapshot: ClubSnapshot }
    const incomingNode = incoming.snapshot.state.nodes[0]
    expect(incoming.snapshot.state.nodes.map(n => n.id)).toEqual([node.id])
    expect(incomingNode).toMatchObject({ priorSubmissionCount: 2, taskWork: { revision: 20 } })
    expect(incomingNode.taskWork?.submissions.map(entry => entry.id)).toEqual(["submission-later"])
    const query = { club: clubId, node: node.id, revision: "20", scope: incoming.snapshot.state.memberReadScope! }
    const history = (selection = {}, token = "t-owner") => call(db, "task_submissions", token, undefined, { ...query, ...selection }, NOW, true)
    expect((await history()).body).toMatchObject({ ok: true, entries: [{ id: "submission-departure" }, { id: "submission-older" }], next: null })
    expect((await history({ after: "submission-peer" })).body).toMatchObject({ reason: "history_changed" })
    expect((await history({ node: done.id })).body).toMatchObject({ reason: "history_changed" })
    const ownIncoming = { club: clubId, revision: String(incoming.snapshot.version), scope: incoming.snapshot.state.memberReadScope! }
    const exportIncoming = (await call(db, "personal_task_export", "t-owner", undefined, ownIncoming)).body as PersonalTaskExportPage
    expect(exportIncoming.entries.map(entry => [entry.nodeId, entry.kind === "submission" ? entry.record.id : "draft"])).toEqual([
      [node.id, "submission-older"], [node.id, "submission-departure"], [node.id, "submission-later"],
    ])
    expect((await history({ submission: "submission-peer", file: "peer" })).status).toBe(400)

    const simulated = (await call(db, "load", "t-pres", undefined, { club: clubId, actAs: "p-c-doe" }, NOW, true)).body as { snapshot: ClubSnapshot }
    expect(simulated.snapshot.state.nodes[0].taskWork?.submissions).toEqual([])
    expect((await history({ scope: simulated.snapshot.state.memberReadScope!, actAs: "p-c-doe" }, "t-pres")).body)
      .toEqual({ ok: true, entries: [], next: null })

    row.state = { ...row.state, people: row.state.people.map(p => p.id === "p-c-doe" ? { ...p, leftOn: "2026-12-02", incomingFor: undefined } : p) }
    const former = (await call(db, "bootstrap", "t-owner")).body as { snapshot: ClubSnapshot }
    const formerNode = former.snapshot.state.nodes[0]
    expect(formerNode).toMatchObject({ title: "Past task", priorSubmissionCount: 1, taskWork: { revision: 2 } })
    expect(formerNode.taskWork?.submissions.map(entry => entry.id)).toEqual(["submission-departure"])
    const formerQuery = { scope: former.snapshot.state.memberReadScope!, revision: "2" }
    expect((await history(formerQuery)).body).toMatchObject({ ok: true, entries: [{ id: "submission-older", files: [{ id: "older" }] }], next: null })
    expect((await history({ ...formerQuery, after: "submission-later" })).body).toMatchObject({ reason: "history_changed" })
    expect((await history({ ...formerQuery, submission: "submission-older", file: "older" })).body).toEqual({ ok: true, file: evidence[0] })
    expect((await history({ ...formerQuery, submission: "submission-later", file: "later" })).status).toBe(400)
    const ownFormer = { ...ownIncoming, scope: former.snapshot.state.memberReadScope!, revision: String(former.snapshot.version) }
    const exportFormer = (await call(db, "personal_task_export", "t-owner", undefined, ownFormer)).body as PersonalTaskExportPage
    expect(exportFormer.entries.map(entry => [entry.title, entry.kind === "submission" ? entry.record.id : "draft"])).toEqual([
      ["Past task", "submission-older"], ["Past task", "submission-departure"],
      ["Past task", "submission-older"], ["Past task", "submission-departure"],
    ])
    expect((await call(db, "personal_task_export", "t-owner", undefined, { ...ownFormer, node: node.id, file: "later" })).status).toBe(400)
    db.clubs.get(clubId)!.state.nodes[0].taskWork!.revision++
    expect((await history(formerQuery)).status).toBe(200)
  })
})

describe("personal task export", () => {
  it("pages only the real seat's prior records and permits exact own inline bytes across the compact snapshot", async () => {
    const { db, clubId } = await withClub()
    const row = db.clubs.get(clubId)!
    const node = { ...seedDemo().nodes[0], id: "export-task", ownerId: "p-c-pres" }
    const ownFile = { id: "mine", name: "old.txt", size: 1, dataUrl: "data:application/octet-stream;base64,YQ==" }
    const peerFile = { ...ownFile, id: "peer", name: "other.txt" }
    const submissions = Array.from({ length: 35 }, (_, i) => ({
      id: `authored-${i + 1}`, authorId: "p-c-pres", details: `Synthetic result ${i + 1}`, savedOn: TODAY, ownerVersion: 1,
      attachmentIds: i === 0 ? [ownFile.id] : [],
    }))
    const ownDraft = { ...submissions[1], details: "Own private draft" }
    const other = { ...submissions[0], id: "teammate-latest", authorId: "p-c-doe", details: "Another person's latest", attachmentIds: [peerFile.id] }
    row.state = { ...row.state, nodes: [{ ...node, taskWork: { version: 2, revision: 37, submissions: [other, ...submissions, { ...other, id: "latest" }],
      files: [ownFile, peerFile], drafts: [ownDraft, { ...other, details: "Another person's draft" }] } }] }
    const boot = (await call(db, "bootstrap", "t-pres")).body as { snapshot: ClubSnapshot }
    const work = boot.snapshot.state.nodes[0].taskWork
    expect(work?.submissions.map(record => record.id)).toEqual(["latest"])
    expect(work?.drafts.map(record => record.details)).toEqual(["Own private draft"])
    expect(boot.snapshot.state.nodes[0].priorSubmissionCount).toBe(36)

    const query = { club: clubId, revision: String(boot.snapshot.version), scope: boot.snapshot.state.memberReadScope! }
    const request = (selection: Record<string, string> = {}, token = "t-pres") => call(db, "personal_task_export", token, undefined, { ...query, ...selection })
    const first = (await request()).body as PersonalTaskExportPage
    expect(first.entries).toHaveLength(24)
    expect(first.entries[0]).toMatchObject({ kind: "draft", record: { details: "Own private draft" } })
    expect(first.entries[1]).toMatchObject({ kind: "submission", files: [{ id: ownFile.id, name: ownFile.name, size: ownFile.size, inline: true }] })
    expect(JSON.stringify(first)).not.toMatch(/data:application|teammate-latest|Another person's draft/)
    const second = (await request({ after: first.next! })).body as PersonalTaskExportPage
    expect(second.next).toBeNull()
    const exported = [...first.entries, ...second.entries].flatMap(entry => entry.kind === "submission" ? [entry.record.id] : [])
    expect(exported).toEqual(submissions.map(entry => entry.id))

    expect((await request({ node: node.id, file: ownFile.id })).body).toEqual({ ok: true, file: ownFile })
    expect((await request({ node: node.id, file: peerFile.id })).status).toBe(400)
    expect((await request({ actAs: "p-c-doe" })).status).toBe(400)
    expect((await request({}, "t-stranger")).status).toBe(403)
    row.version++
    expect((await request({ verify: "1" })).body).toMatchObject({ reason: "export_changed" })
    db.members = db.members.filter(member => member.user_id !== "pres")
    expect((await request()).body).toMatchObject({ reason: "not_member" })
  })
})

describe("club API", () => {
  it("dates a new club in Arizona", () => {
    expect(arizonaToday(Date.UTC(2026, 11, 4, 5))).toBe("2026-12-03") // 22:00 on Dec 3 in Arizona
    expect(arizonaToday(NOW)).toBe(TODAY)
  })

  it("asks for sign-in without a valid token", async () => {
    const db = new FakeDb()
    expect((await call(db, "me", null)).status).toBe(401)
    expect((await call(db, "me", "bad")).status).toBe(401)
  })

  it("boots the verified account in one joined read and falls back from a remembered club it cannot access", async () => {
    const { db, clubId } = await withClub()
    const member = db.members[0]
    const bootstrapMemberships = vi.fn(async (userId: string) => userId === member.user_id ? [{ ...member, club: db.clubs.get(clubId)! }] : [])
    const dbWithBootstrap = Object.assign(db, { bootstrapMemberships })
    const auth = vi.spyOn(db, "userFromToken")
    const load = vi.spyOn(db, "loadClub")
    const guessed = "aaaaaaaa-0000-4000-8000-000000000002"
    const loaded = (await call(dbWithBootstrap, "bootstrap", "t-pres", undefined, { club: guessed })).body as BootstrapResponse
    expect(loaded).toMatchObject({ ok: true, email: "pres@example.test", snapshot: { clubId, personId: member.person_id } })
    expect(auth).toHaveBeenCalledTimes(1)
    expect(bootstrapMemberships).toHaveBeenCalledExactlyOnceWith(member.user_id)
    expect(load).not.toHaveBeenCalled()
    expect((await call(dbWithBootstrap, "bootstrap", "t-stranger", undefined, { club: clubId })).body).toEqual({ ok: true, email: "stranger@example.test", snapshot: null })
    expect((await call(dbWithBootstrap, "bootstrap", null)).status).toBe(401)
  })

  it("denies full reads for a membership whose seat no longer exists", async () => {
    const { db, clubId } = await withClub()
    db.members[0].person_id = "missing"
    expect((await call(db, "bootstrap", "t-pres")).status).toBe(403)
    expect((await call(db, "load", "t-pres", undefined, { club: clubId })).status).toBe(403)
  })

  it("polls membership and date metadata together, then performs a full read when the local day changes", async () => {
    const { db, clubId } = await withClub()
    const member = db.members[0]
    const row = db.clubs.get(clubId)!
    const memberClubVersion = vi.fn(async (userId: string) => userId === member.user_id
      ? { ...member, club: { version: row.version, timezone: row.timezone, today: row.state.today } }
      : null)
    const dbWithVersions = Object.assign(db, { memberClubVersion })
    const load = vi.spyOn(db, "loadClub")
    const membership = vi.spyOn(db, "membership")
    const query = { club: clubId, since: "1", seat: member.person_id }
    expect((await call(dbWithVersions, "load", "t-other", undefined, query)).status).toBe(403)
    expect((await call(dbWithVersions, "load", "t-pres", undefined, query)).body).toEqual({ ok: true, unchanged: true, version: 1 })
    expect(load).not.toHaveBeenCalled()
    expect(membership).not.toHaveBeenCalled()

    const nextDay = (await call(dbWithVersions, "load", "t-pres", undefined, query, Date.UTC(2026, 11, 4, 18))).body
    expect(nextDay).toMatchObject({ snapshot: { version: 2, state: { today: "2026-12-04" } } })
    expect(load).toHaveBeenCalledExactlyOnceWith(clubId)
    expect(db.writes).toBe(1)

    const changedSeat = (await call(dbWithVersions, "load", "t-pres", undefined, { ...query, since: "2", seat: "another-seat" })).body
    expect(changedSeat).toHaveProperty("snapshot.personId", member.person_id)
  })

  it("creates a fresh club for the founder, dated today, and makes them its admin member", async () => {
    const { db, clubId, created } = await withClub()
    expect(created.status).toBe(200)
    const snap = (created.body as { snapshot: ClubSnapshot }).snapshot
    expect(snap.personId).toBe("p-c-pres")
    expect(snap.state.viewerId).toBe("p-c-pres")
    expect(snap.state.today).toBe(TODAY)
    expect(snap.state.org.name).toBe("Fictional Robotics Guild")
    // Nothing of the demo club travels into the new one.
    expect(snap.state.events).toEqual([])
    const me = (await call(db, "me", "t-pres")).body as MeResponse
    expect(me.clubs).toEqual([{ clubId, name: "Fictional Robotics Guild", personId: "p-c-pres", isAdmin: true }])
  })

  it("refuses a create request that is not a completed setup", async () => {
    const db = new FakeDb()
    expect((await call(db, "create", "t-pres", { action: { type: "setAi", enabled: true } })).status).toBe(400)
    expect((await call(db, "create", "t-pres", { action: { ...setup(), inviteCode: "short" } })).status).toBe(400)
    expect(db.clubs.size).toBe(0)
  })

  it("lets an invited officer claim an open seat once", async () => {
    const { db, clubId } = await withClub()
    const joined = await call(db, "join", "t-casey", { invite: INVITE, person: "p-c-vpf" })
    expect(joined.status).toBe(200)
    expect((joined.body as { snapshot: ClubSnapshot }).snapshot.state.viewerId).toBe("p-c-vpf")
    expect((await call(db, "join", "t-other", { invite: INVITE, person: "p-c-vpf" })).body).toMatchObject({ reason: "seat_taken" })
    expect((await call(db, "join", "t-casey", { invite: INVITE, person: "p-c-doe" })).body).toMatchObject({ reason: "already_member" })
    // A seat that is not an officer, or a code that names no club.
    expect((await call(db, "join", "t-x", { invite: INVITE, person: "nobody" })).status).toBe(400)
    expect((await call(db, "join", "t-x", { invite: "00000000-0000-4000-8000-000000000000", person: "p-c-doe" })).status).toBe(400)
    expect((await call(db, "me", "t-casey")).body).toMatchObject({ clubs: [{ clubId, personId: "p-c-vpf", isAdmin: false }] })
  })

  it("returns the joined member's current projection after a concurrent role change", async () => {
    const { db, clubId } = await withClub()
    const lookup = db.clubByInvite.bind(db)
    db.clubByInvite = async code => structuredClone(await lookup(code))
    const join = db.joinClub.bind(db)
    db.joinClub = async (...args) => {
      const outcome = await join(...args)
      const row = db.clubs.get(clubId)!
      row.version++
      row.state = { ...row.state, people: row.state.people.map(person => person.id === args[2] ? { ...person, leftOn: TODAY } : person) }
      return outcome
    }
    const result = await call(db, "join", "t-casey", { invite: INVITE, person: "p-c-vpf" })
    expect(result.body).toMatchObject({ snapshot: { version: 2, personId: "p-c-vpf", state: { events: [], contacts: [] } } })
  })

  it("shows only the club's name and its open officer seats before joining", async () => {
    const { db } = await withClub()
    await call(db, "join", "t-casey", { invite: INVITE, person: "p-c-vpf" })
    const r = (await call(db, "seats", "t-new", undefined, { invite: INVITE })).body
    expect(r).toEqual({ ok: true, club: "Fictional Robotics Guild", seats: [{ personId: "p-c-doe", name: "Emery Shah", role: "Director of Events" }] })
    expect((await call(db, "seats", "t-new", undefined, { invite: "00000000-0000-4000-8000-000000000000" })).status).toBe(400)
  })

  it("lists the open seats before sign-in, and nothing more", async () => {
    const { db } = await withClub()
    await call(db, "join", "t-casey", { invite: INVITE, person: "p-c-vpf" })
    const signedOut = await call(db, "seats", null, undefined, { invite: INVITE })
    expect(signedOut.status).toBe(200)
    expect(signedOut.body).toEqual({ ok: true, club: "Fictional Robotics Guild", seats: [{ personId: "p-c-doe", name: "Emery Shah", role: "Director of Events" }] })
    // No email, invite code, club id or other club content travels in the answer.
    const text = JSON.stringify(signedOut.body)
    for (const hidden of [INVITE, "@", "Build and race", "aaaaaaaa-"]) expect(text).not.toContain(hidden)
    // A bad token is not needed and not checked; a wrong or malformed code is still refused.
    expect((await call(db, "seats", "bad", undefined, { invite: INVITE })).status).toBe(200)
    expect((await call(db, "seats", null, undefined, { invite: "00000000-0000-4000-8000-000000000000" })).status).toBe(400)
    expect((await call(db, "seats", null, undefined, { invite: "not-a-code" })).status).toBe(400)
    // Every other request still needs an account.
    for (const op of ["me", "bootstrap", "load", "actions", "create", "join"] as ClubOp[]) expect((await call(db, op, null)).status).toBe(401)
  })

  it("loads only for members, and says when nothing changed", async () => {
    const { db, clubId } = await withClub()
    expect((await call(db, "load", "t-stranger", undefined, { club: clubId })).status).toBe(403)
    expect((await call(db, "load", "t-pres", undefined, { club: "not-a-uuid" })).status).toBe(400)
    const loaded = (await call(db, "load", "t-pres", undefined, { club: clubId })).body as LoadResponse
    expect("snapshot" in loaded && loaded.snapshot.version).toBe(1)
    expect((await call(db, "load", "t-pres", undefined, { club: clubId, since: "1" })).body).toEqual({ ok: true, unchanged: true, version: 1 })
    expect(db.writes).toBe(0)
  })

  it("runs every change as the signed-in person and refuses what the app's rules refuse for them", async () => {
    const { db, clubId } = await withClub()
    await call(db, "join", "t-emery", { invite: INVITE, person: "p-c-doe" })
    const club = db.clubs.get(clubId)!.state
    const rename: Action = { type: "saveClubSettings", draft: { ...clubDraft(club), name: "Renamed Guild" }, defaults: club.org.settings }
    // The Director of Events is not a club lead: Settings refuses the rename, and so does the server.
    const asOfficer = (await call(db, "actions", "t-emery", { clubId, actions: [rename] })).body as ActionsResponse
    expect(asOfficer.refused).toEqual([0])
    expect(db.clubs.get(clubId)!.version).toBe(1)
    // The president may.
    const asPresident = (await call(db, "actions", "t-pres", { clubId, actions: [rename] })).body as ActionsResponse
    expect(asPresident.refused).toEqual([])
    expect(asPresident.snapshot.version).toBe(2)
    expect(db.clubs.get(clubId)!.name).toBe("Renamed Guild")
    expect((await call(db, "me", "t-emery")).body).toMatchObject({ clubs: [{ name: "Renamed Guild" }] })
  })

  it("saves event-copy changes for a granted officer and protects the saved school deadlines", async () => {
    const { db, clubId } = await withClub()
    await call(db, "join", "t-emery", { invite: INVITE, person: "p-c-doe" })
    const row = db.clubs.get(clubId)!
    const run = instantiateWorkflowTemplate(row.state, { ...seedDemo(TODAY, "v2").events[0], id: "preview-event", date: "2027-04-15" }, { templateId: STANDARD_WORKFLOW_TEMPLATE_ID })
    expect(run.error).toBeUndefined()
    const snapshot = run.event.workflowRun!.snapshot
    const stepTeams = snapshot.teamMap!.stepTeams
    const graph = snapshot.milestoneGraph ?? createDisplayMilestoneGraph(snapshot.steps, stepTeams)
    const task = run.nodes.find(node => node.stepKey === "plan")!
    const school = snapshot.steps.find(isAsuStep)!
    const state = { ...row.state, events: [run.event], nodes: run.nodes }
    db.clubs.set(clubId, { ...row, state })
    const update: Action = {
      type: "editRunFlow", eventId: run.event.id,
      definition: { steps: snapshot.steps.map(step => step.key === task.stepKey ? { ...step, title: "Review event plan" } : step), stepTeams, graph },
    }

    const denied = (await call(db, "actions", "t-emery", { clubId, actions: [update] })).body as ActionsResponse
    expect(denied.refused).toEqual([0])
    expect(db.writes).toBe(0)

    const grant: Action = { type: "savePermissions", permissions: { "events.editSteps": ["c-doe"] } }
    expect(((await call(db, "actions", "t-pres", { clubId, actions: [grant] })).body as ActionsResponse).refused).toEqual([])
    const saved = (await call(db, "actions", "t-emery", { clubId, actions: [update] })).body as ActionsResponse
    expect(saved.refused).toEqual([])
    expect(saved.snapshot.state.nodes.find(node => node.id === task.id)?.title).toBe("Review event plan")
    expect(saved.snapshot.state.org.workflowTemplates).toEqual(state.org.workflowTemplates)

    const invalid = structuredClone(update)
    invalid.definition.graph.taskAnchors[school.key].offsetDays += 1
    const refused = (await call(db, "actions", "t-emery", { clubId, actions: [invalid] })).body as ActionsResponse
    expect(refused.refused).toEqual([0])
    expect(refused.snapshot.version).toBe(saved.snapshot.version)
  })

  it("refuses demo actor, AI settings, reset, clock, and link actions", async () => {
    const { db, clubId } = await withClub()
    const blocked: Action[] = [
      { type: "setViewer", viewerId: "p-c-vpf" }, { type: "reset" }, { type: "advanceClock", days: 2 }, { type: "setAi", enabled: false },
      { type: "replace", state: seedDemo(undefined, "v2") }, setup(),
      { type: "officerAction", token: "x", reply: "claim" }, { type: "taskAccessAction", token: "x", update: {} as never },
    ]
    const request = { clubId, actions: [...blocked, { type: "saveClubProfile", profile: { name: "Fictional New Name" } }] }
    const r = (await call(db, "actions", "t-pres", request)).body as ActionsResponse
    expect(r.refused).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
    expect(r.snapshot.state.viewerId).toBe("p-c-pres")
    expect(r.snapshot.state.aiEnabled).toBe(true)
    expect(r.snapshot.state.org.name).toBe("Fictional New Name")
    expect(r.snapshot.state.today).toBe(TODAY)
  })

  it("does not let an invite code edit another officer's profile", async () => {
    const { db, clubId } = await withClub()
    await call(db, "join", "t-emery", { invite: INVITE, person: "p-c-doe" })
    const other = db.clubs.get(clubId)!.state.people.find(p => p.id === "p-c-vpf")!
    const r = (await call(db, "actions", "t-emery", { clubId, actions: [{ type: "saveProfile", personId: "p-c-vpf", patch: { ...other, name: "Changed" }, invite: INVITE }] })).body as ActionsResponse
    expect(r.refused).toEqual([0])
  })

  it("rejects malformed action lists", async () => {
    const { db, clubId } = await withClub()
    for (const actions of [[], "x", [{}], Array.from({ length: 21 }, () => ({ type: "setAi", enabled: true }))]) {
      expect((await call(db, "actions", "t-pres", { clubId, actions })).status).toBe(400)
    }
  })

  it("applies the change to the newest copy when another officer saved first, and gives up after repeated races", async () => {
    const { db, clubId } = await withClub()
    db.loseRaces = 2
    const won = (await call(db, "actions", "t-pres", { clubId, actions: [{ type: "saveClubProfile", profile: { name: "Fictional New Name" } }] })).body as ActionsResponse
    expect(won.refused).toEqual([])
    expect(db.clubs.get(clubId)!.name).toBe("Fictional New Name")
    db.loseRaces = SAVE_ATTEMPTS
    expect((await call(db, "actions", "t-pres", { clubId, actions: [{ type: "saveClubProfile", profile: { name: "Another Fictional Name" } }] })).body).toMatchObject({ reason: "busy" })
  })

  it("refuses to retry a write when the requesting account no longer holds the original seat", async () => {
    const { db, clubId } = await withClub()
    const save = vi.spyOn(db, "saveClub").mockImplementationOnce(async () => {
      db.members = []
      return false
    })
    const reply = await call(db, "actions", "t-pres", { clubId, actions: [{ type: "saveClubProfile", profile: { name: "Fictional New Name" } }] })
    expect(reply).toMatchObject({ status: 403, body: { reason: "not_member" } })
    expect(save).toHaveBeenCalledTimes(1)
    expect(db.clubs.get(clubId)!.name).toBe("Fictional Robotics Guild")
  })

  it("rejects missing and old seat bindings before a reassigned account can change the club", async () => {
    const { db, clubId } = await withClub()
    await call(db, "join", "t-emery", { invite: INVITE, person: "p-c-doe" })
    const formerSeat = db.members[1].person_id
    db.members = [{ ...db.members[0], user_id: "emery" }]
    const actions: Action[] = [{ type: "saveClubProfile", profile: { name: "Fictional New Name" } }]
    for (const expectedPersonId of [undefined, formerSeat]) {
      const reply = await call(db, "actions", "t-emery", { clubId, expectedPersonId, actions })
      expect(reply).toMatchObject({ status: 403, body: { reason: "not_member" } })
    }
    expect(db.writes).toBe(0)
    const current = await call(db, "actions", "t-emery", { clubId, expectedPersonId: "p-c-pres", actions })
    expect(current.body).toMatchObject({ snapshot: { state: { org: { name: "Fictional New Name" } } }, refused: [] })
  })

  it("allows delivery requests only in an enabled real club and never while testing another seat", async () => {
    const { db, clubId } = await withClub()
    const make: Action = { type: "createTasks", id: "assignment-fixture", sentence: "Check the fictional sign-in sheet", tasks: [
      { title: "Check the fictional sign-in sheet", ownerId: "p-c-vpf", eventId: null },
    ], date: TODAY, buffered: false }
    expect((await call(db, "actions", "t-pres", { clubId, actions: [make] })).body).toMatchObject({ refused: [] })
    const send: Action = { type: "sendTaskEmail", nodeId: "assignment-fixture:0", delivery: { ownerId: "p-c-vpf", ownerVersion: 0 } }
    expect((await call(db, "actions", "t-pres", { clubId, actions: [send] })).status).toBe(400)
    db.assignmentEmail = true
    db.clubs.get(clubId)!.is_test = true
    expect((await call(db, "actions", "t-pres", { clubId, actions: [send] })).status).toBe(400)
    db.clubs.get(clubId)!.is_test = false
    expect((await call(db, "actions", "t-pres", { clubId, actions: [send], actAs: "p-c-vpf" }, undefined, NOW, true)).status).toBe(400)
    const node = db.clubs.get(clubId)!.state.nodes.find(n => n.id === send.nodeId)!
    node.ownerId = "p-c-doe"
    node.ownerVersion = 1
    expect((await call(db, "actions", "t-pres", { clubId, actions: [send] })).body).toMatchObject({ refused: [0] })
    node.ownerId = "p-c-vpf"
    node.ownerVersion = 2
    expect((await call(db, "actions", "t-pres", { clubId, actions: [send] })).body).toMatchObject({ refused: [0] })
    const queued = await call(db, "actions", "t-pres", { clubId, actions: [{ ...send, delivery: { ownerId: node.ownerId, ownerVersion: 2 } }] })
    expect(queued.body).toMatchObject({ refused: [], snapshot: { assignmentEmail: true, state: { taskEmails: [{ deliveryRequested: true, ownerVersion: 2 }] } } })
  })

  it("rolls back every action in an atomic request but keeps independent accepted actions", async () => {
    const { db, clubId } = await withClub()
    const actions: Action[] = [{ type: "saveClubProfile", profile: { name: "Fictional New Name" } }, { type: "reset" }]
    const rejected = (await call(db, "actions", "t-pres", { clubId, actions, atomic: true })).body as ActionsResponse
    expect(rejected.refused).toEqual([0, 1])
    expect(rejected.snapshot.state.org.name).toBe("Fictional Robotics Guild")
    expect(db.writes).toBe(0)
    const independent = (await call(db, "actions", "t-pres", { clubId, actions })).body as ActionsResponse
    expect(independent.refused).toEqual([1])
    expect(independent.snapshot.state.org.name).toBe("Fictional New Name")
    expect(db.writes).toBe(1)
  })

  it("replays an acknowledged write without a second save or exposing its private receipt", async () => {
    const { db, clubId } = await withClub()
    const actions: Action[] = [{ type: "saveClubProfile", profile: { name: "Fictional Club Replay" } }]
    const mutationId = "aaaabbbb-1234-4321-8765-ffffeeee1111"
    const first = await call(db, "actions", "t-pres", { clubId, actions, atomic: true, mutationId })
    expect(first.status).toBe(200)
    expect(JSON.stringify(first.body)).not.toContain(mutationId)
    expect(JSON.stringify(db.clubs.get(clubId)?.state)).toContain(mutationId)
    const after = await call(db, "actions", "t-pres", { clubId, actions: [{ type: "saveClubProfile", profile: { name: "Newer fictional name" } }] })
    expect(after.status).toBe(200)
    const replay = (await call(db, "actions", "t-pres", { clubId, actions, atomic: true, mutationId })).body as ActionsResponse
    expect(replay.refused).toEqual([])
    expect(replay.snapshot.state.org.name).toBe("Newer fictional name")
    const read = await call(db, "load", "t-pres", undefined, { club: clubId })
    expect(JSON.stringify(read.body)).not.toContain(mutationId)
    expect(db.writes).toBe(2)
    expect((await call(db, "actions", "t-pres", { clubId, actions: [{ type: "reset" }], mutationId })).status).toBe(400)
    expect(db.writes).toBe(2)
  })

  it("protects shared drafts across two tabs and lost replies, including publication and deletion", async () => {
    const { db, clubId } = await withClub()
    const id = "shared-template"
    const post = async (action: Action, mutationId?: string) =>
      (await call(db, "actions", "t-pres", { clubId, actions: [action], atomic: true, mutationId })).body as ActionsResponse
    const get = (state = db.clubs.get(clubId)!.state) => getWorkflowTemplate(state, id)!
    const expected = (template = get()) => {
      const { version, draft } = workflowDraftHead(template)
      return { version, digest: draft ? createHash("sha256").update(stableJson(draft)).digest("hex") : null }
    }
    expect((await post({ type: "duplicateWorkflowTemplate", sourceId: STANDARD_WORKFLOW_TEMPLATE_ID, id, name: "Shared workshop" })).refused).toEqual([])
    const initial = get()
    const first = { type: "saveWorkflowTemplateDraft" as const, id, draft: { ...initial.draft!, name: "First tab" }, expected: expected(initial) }
    const second = { ...first, draft: { ...initial.draft!, name: "Second tab" } }
    const originalMutation = "aaaabbbb-1234-4321-8765-ffffeeee1111"
    const sameAccountOtherTab = "aaaabbbb-1234-4321-8765-ffffeeee1112"
    expect((await post({ ...first, expected: undefined })).refused).toEqual([0])
    const replies = await Promise.all([post(first, originalMutation), post(second, sameAccountOtherTab)])
    const winningIndex = replies.findIndex(reply => reply.refused.length === 0)
    expect(winningIndex).toBeGreaterThanOrEqual(0)
    expect(replies[1 - winningIndex].refused).toEqual([0])
    const winner = winningIndex === 0 ? first : second
    const winnerId = winningIndex === 0 ? originalMutation : sameAccountOtherTab
    expect(get().draft?.name).toBe(winner.draft.name)
    expect(db.writes).toBe(2)

    const onWinner = expected()
    const later = { ...first, draft: { ...get().draft!, name: "Reviewed shared edit" }, expected: onWinner }
    expect((await post(later)).refused).toEqual([])
    const replay = await post(winner, winnerId)
    expect(replay.refused).toEqual([])
    expect(get(replay.snapshot.state).draft?.name).toBe("Reviewed shared edit")
    expect(db.writes).toBe(3)
    expect((await post({ type: "archiveWorkflowTemplate", id, expected: onWinner })).refused).toEqual([0])
    expect((await post({ type: "discardWorkflowTemplateDraft", id, expected: onWinner })).refused).toEqual([0])
    expect((await post({ type: "publishWorkflowTemplate", id, expectedDraft: winner.draft })).refused).toEqual([0])
    const current = get()
    expect((await post({ type: "publishWorkflowTemplate", id, expectedDraft: current.draft })).refused).toEqual([])
    expect(get().versions.at(-1)?.name).toBe("Reviewed shared edit")
    expect(get().draft).toBeUndefined()

    const beforeArchive = expected()
    expect(beforeArchive).toEqual({ version: 1, digest: null })
    expect((await post({ type: "archiveWorkflowTemplate", id, expected: beforeArchive })).refused).toEqual([])
    expect((await post({ ...first, draft: { ...first.draft, baseVersion: 1 }, expected: beforeArchive })).refused).toEqual([0])
    expect(get().archivedOn).toBeTruthy()
    expect(get().versions.at(-1)?.name).toBe("Reviewed shared edit")
  })

  it("merges different profile fields and refuses a stale write to the same field", async () => {
    const { db, clubId } = await withClub()
    const save = async (action: Action) => (await call(db, "actions", "t-pres", { clubId, actions: [action], atomic: true })).body as ActionsResponse
    const name = "Fictional Workshop Guild"
    const mission = "Learn to build imaginary robots."
    const prior = db.clubs.get(clubId)!.state.org
    expect((await save({ type: "saveClubProfile", profile: { name }, expected: { name: prior.name } })).refused).toEqual([])
    const edited = await save({ type: "saveClubProfile", profile: { mission }, expected: { mission: prior.mission } })
    expect(edited.snapshot.state.org).toMatchObject({ name, mission })
    const stale = await save({ type: "saveClubProfile", profile: { name: "Stale name" }, expected: { name: prior.name } })
    expect(stale.refused).toEqual([0])
    expect(stale.snapshot.state.org).toMatchObject({ name, mission })
  })

  it("refuses new browser-only task files and allows an acknowledged text submission", async () => {
    const { db, clubId } = await withClub()
    const row = db.clubs.get(clubId)!
    const seed = seedDemo(undefined, "v2")
    const node = { ...seed.nodes.find(n => n.stepKey === "venue")!, eventId: null, ownerId: "p-c-pres", ownerVersion: 0, status: "accepted" as const }
    row.state = { ...row.state, nodes: [node] }
    const action = {
      type: "saveTaskWork", nodeId: node.id,
      input: { details: "Fictional booking reference", attachments: [], submit: true, expectedOwnerId: "p-c-pres", expectedOwnerVersion: 0, expectedRevision: 0 },
    } satisfies Action
    const withFile = { ...action, input: { ...action.input, attachments: [{ id: "file-1", name: "booking.txt", size: 5, blobKey: "local-only" }] } }
    const post = async (change: Action) => (await call(db, "actions", "t-pres", { clubId, actions: [change], atomic: true })).body as ActionsResponse
    expect((await post(withFile)).refused).toEqual([0])
    expect((await post({ ...action, authorization: { kind: "legacy", token: "fictional" } })).refused).toEqual([0])
    expect(db.writes).toBe(0)
    const accepted = await post(action)
    expect(accepted.refused).toEqual([])
    expect(accepted.snapshot.state.nodes[0].taskWork?.submissions[0]).toMatchObject({ details: "Fictional booking reference", attachmentIds: [] })
  })

  it("stages attachments privately, commits references with submissions, and reads them for authorized seats", async () => {
    const { db, clubId } = await withClub()
    const row = db.clubs.get(clubId)!
    const seed = seedDemo(undefined, "v2")
    const node = { ...seed.nodes.find(n => n.stepKey === "venue")!, eventId: null, ownerId: "p-c-doe", ownerVersion: 4, status: "accepted" as const }
    row.state = { ...row.state, nodes: [node] }
    await call(db, "join", "t-owner", { invite: INVITE, person: "p-c-doe" })
    await call(db, "join", "t-member", { invite: INVITE, person: "p-c-vpf" })
    const stored = new Map<string, TaskFileRow>(), objects = new Map<string, Uint8Array>()
    db.taskFileUploads = true
    db.taskFiles = {
      async reserve(file) {
        const existing = stored.get(file.id)
        if (existing) return existing.sha256 === file.sha256 && existing.actor_user_id === file.actor_user_id
          ? { outcome: "existing", row: existing } : { outcome: "invalid" }
        const metadata = { ...file, status: "uploading" as const, expires_at: "2026-12-04T20:00:00.000Z" }
        stored.set(file.id, metadata)
        return { outcome: "reserved", row: metadata }
      },
      async upload(file, content) { objects.set(file.id, content) },
      async ready(file) { file.status = "ready"; return true },
      async load(club, ids) { return ids.flatMap(id => { const file = stored.get(id); return file?.club_id === club ? [file] : [] }) },
      async download(file) { return objects.get(file.id)! },
    }
    const id = "aaaaaaaa-ffff-4333-8333-000000000001", name = "Fictional evidence.txt"
    const bytes = new TextEncoder().encode("Fictional room booking note")
    const query = new URLSearchParams({ club: clubId, node: node.id, id, ownerVersion: "4" })
    const file = (token: string | null, content?: Uint8Array) => handleTaskFile({ token, query, content, name }, db)
    expect((await file(null, bytes)).status).toBe(401)
    expect((await file("t-member", bytes)).status).toBe(403)
    expect((await file("t-owner", new Uint8Array([0]))).status).toBe(400)
    const uploaded = await file("t-owner", bytes)
    expect(uploaded).toMatchObject({ status: 200, body: { attachment: { id, name, size: bytes.length, storage: "club" } } })
    expect((await file("t-owner", bytes)).body).toEqual(uploaded.body)
    expect((await file("t-member")).status).toBe(404)
    const attachment = { id, name, size: bytes.length, storage: "club" as const }
    const action = {
      type: "saveTaskWork", nodeId: node.id, input: {
        attachments: [attachment], details: "Fictional task result", submit: true,
        expectedRevision: 0, expectedOwnerVersion: node.ownerVersion, expectedOwnerId: node.ownerId,
      },
    } satisfies Action
    const post = (token: string, change: Action) => call(db, "actions", token, { clubId, actions: [change], atomic: true })
    expect((await post("t-pres", action)).body).toMatchObject({ refused: [0] })
    expect((await post("t-owner", { ...action, input: { ...action.input, attachments: [{ ...attachment, name: "different.txt" }] } })).body).toMatchObject({ refused: [0] })
    expect((await post("t-owner", { ...action, input: { ...action.input, submit: false } })).body).toMatchObject({ refused: [0] })
    expect((await post("t-owner", action)).body).toMatchObject({ refused: [], snapshot: { taskFiles: true, taskFileUploads: true } })
    expect(stored.get(id)?.status).toBe("attached")
    expect((await file("t-member")).body).toEqual(bytes)
    query.set("actAs", "p-c-doe")
    expect((await file("t-pres")).status).toBe(404)
    query.delete("actAs")
    expect((await file("t-outsider")).status).toBe(404)
    const nextId = "aaaaaaaa-ffff-4333-8333-000000000002"
    const nextQuery = new URLSearchParams(query)
    nextQuery.set("id", nextId)
    const stageNext = () => handleTaskFile({ token: "t-owner", query: nextQuery, content: bytes, name }, db)
    expect((await stageNext()).status).toBe(200)
    db.taskFileUploads = false
    expect((await stageNext()).status).toBe(503)
    const revision2 = { ...action, input: { ...action.input, expectedRevision: 1 } }
    const useStaged = { ...revision2, input: { ...revision2.input, attachments: [{ ...attachment, id: nextId }] } }
    expect((await post("t-owner", useStaged)).body).toMatchObject({ refused: [0], snapshot: { taskFiles: true, taskFileUploads: false } })
    expect(stored.get(nextId)?.status).toBe("ready")
    expect((await post("t-owner", revision2)).body).toMatchObject({ refused: [], snapshot: { taskFiles: true, taskFileUploads: false } })
    expect((await file("t-member")).body).toEqual(bytes)
    const committed = db.clubs.get(clubId)!.state
    const committedNode = committed.nodes[0]
    const changeSeat = (id: string, status: { incomingFor?: string; leftOn?: string | null }) => {
      committed.people = committed.people.map(person => person.id === id ? { ...person, ...status } : person)
    }
    changeSeat("p-c-vpf", { incomingFor: "c-doe" })
    changeSeat("p-c-doe", { incomingFor: "c-vpf" })
    expect(committedNode.status).toBe("done")
    expect((await file("t-owner")).status).toBe(404)
    committedNode.status = "accepted"
    expect((await file("t-member")).status).toBe(404)
    expect((await file("t-owner")).body).toEqual(bytes)
    changeSeat("p-c-doe", { incomingFor: undefined, leftOn: "2026-12-02" })
    expect((await file("t-owner")).status).toBe(404)
    changeSeat("p-c-doe", { leftOn: TODAY })
    expect((await file("t-owner")).body).toEqual(bytes)
    db.members = db.members.filter(member => member.user_id !== "member")
    expect((await file("t-member")).status).toBe(404)
    expect((await file("t-owner")).body).toEqual(bytes)
  })

  it("moves the club's date forward to today when a day has passed", async () => {
    const { db, clubId } = await withClub()
    const later = Date.UTC(2026, 11, 6, 18)
    const r = (await call(db, "load", "t-pres", undefined, { club: clubId }, later)).body as LoadResponse
    expect("snapshot" in r && r.snapshot.state.today).toBe("2026-12-06")
    expect(db.clubs.get(clubId)!.state.today).toBe("2026-12-06")
    // catchUpToday never moves a club back.
    const s = db.clubs.get(clubId)!.state
    expect(catchUpToday(s, TODAY)).toBe(s)
  })

  it("dates each club in its own time zone", async () => {
    const { db, clubId } = await withClub()
    db.clubs.get(clubId)!.timezone = "Pacific/Auckland"
    const r = (await call(db, "load", "t-pres", undefined, { club: clubId })).body as LoadResponse
    // 18:00 UTC on 2026-12-03 is already the morning of 2026-12-04 in Auckland, and still 11:00 on the 3rd in Arizona.
    expect("snapshot" in r && r.snapshot.state.today).toBe("2026-12-04")
    expect(dateIn("Pacific/Auckland", NOW)).toBe("2026-12-04")
    expect(dateIn("Not/AZone", NOW)).toBe(TODAY)
  })

  it("records who saved and which kinds of action, never what they held", async () => {
    const { db, clubId } = await withClub()
    await call(db, "actions", "t-pres", { clubId, actions: [{ type: "saveClubProfile", profile: { name: "Fictional New Name" } }] })
    expect(db.audits.at(-1)).toEqual({ clubId, note: { userId: "pres", personId: expect.any(String), actions: ["saveClubProfile"] } })
    await call(db, "load", "t-pres", undefined, { club: clubId }, Date.UTC(2026, 11, 6, 18))
    expect((db.audits.at(-1)!.note as AuditNote).actions).toEqual([])
  })

  it("builds the new club from the action only", () => {
    const club = newClub({ action: setup() }, TODAY)
    expect(club.ok && club.invite).toBe(INVITE)
    expect(newClub(undefined, TODAY).ok).toBe(false)
  })
})

describe("Give points through the club API", () => {
  it("saves a cheer with a long enough note for the sender and shows it to the recipient", async () => {
    const { db, clubId } = await withClub()
    expect((await call(db, "join", "t-successor", { invite: INVITE, person: "p-c-vpf" })).status).toBe(200)
    const cheer = (note: string): Action => ({ type: "cheerAction", action: { kind: "send", toIds: ["p-c-vpf"], points: 150, note, card: "teamwork" } })
    // Nine characters: the server refuses it as the form does, and nothing is written.
    const short = await call(db, "actions", "t-pres", { clubId, actions: [cheer("Thank you")] })
    expect((short.body as ActionsResponse).refused).toEqual([0])
    const sent = await call(db, "actions", "t-pres", { clubId, actions: [cheer("Thanks for setting up the room.")] })
    expect(sent.status).toBe(200)
    expect((sent.body as ActionsResponse).refused).toEqual([])
    expect(db.clubs.get(clubId)!.state.cheers?.cheers).toMatchObject([{ fromId: "p-c-pres", toIds: ["p-c-vpf"], points: 150, note: "Thanks for setting up the room." }])
    const seen = await call(db, "load", "t-successor", undefined, { club: clubId })
    expect((seen.body as { snapshot: ClubSnapshot }).snapshot.state.cheers?.cheers.map(c => c.note)).toEqual(["Thanks for setting up the room."])
  })
})

describe("one club per account (docs/adr/0001-one-club-per-account.md)", () => {
  const SECOND_INVITE = "87654321-4321-4321-4321-cba987654321"
  const secondSetup = () => ({ ...setup(), draft: draft(seedDemo(undefined, "v2"), "o"), inviteCode: SECOND_INVITE })
  const refusal = { status: 409, body: { ok: false, reason: "already_in_other_club", message: expect.stringContaining("only one club") } }

  it("refuses to create a second club for an account that already belongs to one", async () => {
    const { db, clubId } = await withClub()
    expect(await call(db, "create", "t-pres", { action: secondSetup() })).toMatchObject(refusal)
    expect(db.clubs.size).toBe(1)
    expect((await call(db, "me", "t-pres")).body).toMatchObject({ clubs: [{ clubId }] })
    // A member who joined by invite cannot start a club either.
    await call(db, "join", "t-casey", { invite: INVITE, person: "p-c-vpf" })
    expect(await call(db, "create", "t-casey", { action: secondSetup() })).toMatchObject(refusal)
    expect(db.clubs.size).toBe(1)
  })

  it("refuses to join another club while the account belongs to one, and leaves the seat open", async () => {
    const { db } = await withClub()
    const other = await call(db, "create", "t-other", { action: secondSetup() })
    const otherId = (other.body as { snapshot: ClubSnapshot }).snapshot.clubId
    expect(await call(db, "join", "t-pres", { invite: SECOND_INVITE, person: "p-o-doe" })).toMatchObject(refusal)
    // Also an officer who joined a club by invite.
    await call(db, "join", "t-casey", { invite: INVITE, person: "p-c-vpf" })
    expect(await call(db, "join", "t-casey", { invite: SECOND_INVITE, person: "p-o-doe" })).toMatchObject(refusal)
    expect(db.members.filter(m => m.club_id === otherId).map(m => m.person_id)).toEqual(["p-o-pres"])
    expect((await call(db, "seats", null, undefined, { invite: SECOND_INVITE })).body).toMatchObject({ seats: expect.arrayContaining([expect.objectContaining({ personId: "p-o-doe" })]) })
    expect(((await call(db, "me", "t-casey")).body as MeResponse).clubs).toHaveLength(1)
  })

  it("keeps the same-club, invalid and seat-taken outcomes", async () => {
    const { db } = await withClub()
    // The founder joining their own club again, and an officer claiming a second seat in the same club: already_member.
    expect((await call(db, "join", "t-pres", { invite: INVITE, person: "p-c-doe" })).body).toMatchObject({ reason: "already_member" })
    await call(db, "join", "t-casey", { invite: INVITE, person: "p-c-vpf" })
    expect((await call(db, "join", "t-casey", { invite: INVITE, person: "p-c-vpf" })).body).toMatchObject({ reason: "already_member" })
    // An account in no club still joins, and still meets seat_taken and invalid as before.
    expect((await call(db, "join", "t-new", { invite: INVITE, person: "p-c-vpf" })).body).toMatchObject({ reason: "seat_taken" })
    expect((await call(db, "join", "t-new", { invite: INVITE, person: "nobody" })).status).toBe(400)
    expect((await call(db, "join", "t-new", { invite: INVITE, person: "p-c-doe" })).status).toBe(200)
  })

  it("refuses in the server even when the database does not have the one-club rule yet", async () => {
    /** A database before migration 20261205010000: create_club and join_club do not look at other clubs. */
    class BeforeMigrationDb extends FakeDb {
      override async createClub(userId: string, name: string, invite: string, personId: string, state: DemoState): Promise<CreateOutcome> {
        const id = "aaaaaaaa-0000-4000-8000-00000000000" + (this.clubs.size + 1)
        this.clubs.set(id, { id, name, invite_code: invite, state: structuredClone(state), version: 1, timezone: "America/Phoenix" })
        this.members.push({ club_id: id, user_id: userId, person_id: personId, is_admin: true })
        return { outcome: "created", clubId: id }
      }
      override async joinClub(userId: string, invite: string, personId: string): Promise<JoinOutcome> {
        const club = (await this.clubByInvite(invite))!
        if (this.members.some(m => m.club_id === club.id && m.user_id === userId)) return "already_member"
        this.members.push({ club_id: club.id, user_id: userId, person_id: personId, is_admin: false })
        return "joined"
      }
    }
    const db = new BeforeMigrationDb()
    await call(db, "create", "t-pres", { action: setup() })
    await call(db, "create", "t-other", { action: secondSetup() })
    expect(await call(db, "create", "t-pres", { action: { ...secondSetup(), inviteCode: "11111111-2222-4333-8444-555555555555" } })).toMatchObject(refusal)
    expect(await call(db, "join", "t-pres", { invite: SECOND_INVITE, person: "p-o-doe" })).toMatchObject(refusal)
    expect(db.clubs.size).toBe(2)
    expect(db.members.filter(m => m.user_id === "pres")).toHaveLength(1)
    expect((await call(db, "join", "t-pres", { invite: INVITE, person: "p-c-doe" })).body).toMatchObject({ reason: "already_member" })
  })

  it("passes on the database's refusal when the account gained a club between the check and the write", async () => {
    const db = new FakeDb()
    // The handler's own check sees no club (another request is still committing); the database's unique index still refuses.
    db.memberships = async () => []
    db.members.push({ club_id: "aaaaaaaa-0000-4000-8000-000000000009", user_id: "pres", person_id: "x", is_admin: true })
    expect(await call(db, "create", "t-pres", { action: setup() })).toMatchObject(refusal)
    expect(db.clubs.size).toBe(0)
    const fresh = await call(db, "create", "t-other", { action: secondSetup() })
    expect(fresh.status).toBe(200)
    expect(await call(db, "join", "t-pres", { invite: SECOND_INVITE, person: "p-o-doe" })).toMatchObject(refusal)
  })
})

describe("test-mode member switching", () => {
  const FLAG_ON = true
  const asTest = (db: ClubDb, op: ClubOp, token: string, body?: unknown, query?: Record<string, string>, flag = FLAG_ON) => call(db, op, token, body, query, NOW, flag)
  const renameFor = (state: DemoState): Action => ({ type: "saveClubSettings", draft: { ...clubDraft(state), name: "Renamed Guild" }, defaults: state.org.settings })
  const ownProfile = (state: DemoState, personId: string, name: string): Action => {
    const me = state.people.find(p => p.id === personId)!
    return { type: "saveProfile", personId, patch: { ...me, name } }
  }

  it("is off by default: an act-as request is refused for actions and ignored for load", async () => {
    const { db, clubId } = await withClub()
    const club = db.clubs.get(clubId)!.state
    const r = await call(db, "actions", "t-pres", { clubId, actions: [{ type: "setAi", enabled: false }], actAs: "p-c-doe" })
    expect(r).toMatchObject({ status: 400, body: { reason: "invalid" } })
    expect(db.clubs.get(clubId)!.version).toBe(1)
    expect(db.clubs.get(clubId)!.state.aiEnabled).toBe(club.aiEnabled)
    const loaded = (await call(db, "load", "t-pres", undefined, { club: clubId, actAs: "p-c-doe" })).body as LoadResponse
    expect("snapshot" in loaded && loaded.snapshot.state.viewerId).toBe("p-c-pres")
    expect("snapshot" in loaded && loaded.snapshot).not.toHaveProperty("actingAs")
    expect("snapshot" in loaded && loaded.snapshot).not.toHaveProperty("testViewAs")
  })

  it("tells the president it is allowed only when the server flag is on", async () => {
    const { db, clubId } = await withClub()
    const on = (await asTest(db, "load", "t-pres", undefined, { club: clubId })).body as LoadResponse
    expect("snapshot" in on && on.snapshot.testViewAs).toBe(true)
    const off = (await call(db, "load", "t-pres", undefined, { club: clubId })).body as LoadResponse
    expect("snapshot" in off && off.snapshot.testViewAs).toBeUndefined()
  })

  it("with the flag on, lets the president act as a member, under that member's own permission rules", async () => {
    const { db, clubId } = await withClub()
    await call(db, "join", "t-emery", { invite: INVITE, person: "p-c-doe" })
    const club = db.clubs.get(clubId)!.state
    const loaded = (await asTest(db, "load", "t-pres", undefined, { club: clubId, actAs: "p-c-doe" })).body as LoadResponse
    expect("snapshot" in loaded && loaded.snapshot).toMatchObject({ personId: "p-c-pres", actingAs: "p-c-doe", testViewAs: true, state: { viewerId: "p-c-doe" } })
    // The president may rename the club, but the Director of Events may not, so acting as them the rename is refused.
    const refused = (await asTest(db, "actions", "t-pres", { clubId, actions: [renameFor(club)], actAs: "p-c-doe" })).body as ActionsResponse
    expect(refused.refused).toEqual([0])
    expect(db.clubs.get(clubId)!.name).toBe("Fictional Robotics Guild")
    // What the member may do (their own profile) runs as the member, and the audit row names both seats.
    const allowed = (await asTest(db, "actions", "t-pres", { clubId, actions: [ownProfile(club, "p-c-doe", "Emery Shah-Test")], actAs: "p-c-doe" })).body as ActionsResponse
    expect(allowed.refused).toEqual([])
    expect(allowed.snapshot).toMatchObject({ personId: "p-c-pres", actingAs: "p-c-doe", state: { viewerId: "p-c-doe" } })
    expect(db.clubs.get(clubId)!.state.people.find(p => p.id === "p-c-doe")!.name).toBe("Emery Shah-Test")
    expect(db.audits.at(-1)!.note).toEqual({ userId: "pres", personId: "p-c-pres", actions: ["saveProfile"], actingAs: "p-c-doe" })
    // Acting as yourself is the ordinary path: no acted-as seat in the audit row.
    await asTest(db, "actions", "t-pres", { clubId, actions: [{ type: "saveClubProfile", profile: { name: "Fictional New Name" } }], actAs: "p-c-pres" })
    expect(db.audits.at(-1)!.note).toEqual({ userId: "pres", personId: "p-c-pres", actions: ["saveClubProfile"] })
  })

  it("with the flag on, refuses a member whose seat is not the president", async () => {
    const { db, clubId } = await withClub()
    await call(db, "join", "t-emery", { invite: INVITE, person: "p-c-doe" })
    const r = await asTest(db, "actions", "t-emery", { clubId, actions: [{ type: "setAi", enabled: false }], actAs: "p-c-pres" })
    expect(r).toMatchObject({ status: 400, body: { reason: "invalid" } })
    expect(db.clubs.get(clubId)!.version).toBe(1)
    const loaded = (await asTest(db, "load", "t-emery", undefined, { club: clubId, actAs: "p-c-pres" })).body as LoadResponse
    expect("snapshot" in loaded && loaded.snapshot.state.viewerId).toBe("p-c-doe")
    expect("snapshot" in loaded && loaded.snapshot).not.toHaveProperty("testViewAs")
    expect("snapshot" in loaded && loaded.snapshot).not.toHaveProperty("actingAs")
  })

  it("with the flag on, refuses a person who is not in this club", async () => {
    const { db, clubId } = await withClub()
    const other = { ...setup(), draft: draft(seedDemo(undefined, "v2"), "o"), inviteCode: "87654321-4321-4321-4321-cba987654321" }
    await call(db, "create", "t-other", { action: other })
    expect([...db.clubs.values()].some(c => c.state.people.some(p => p.id === "p-o-doe"))).toBe(true)
    for (const actAs of ["p-o-doe", "nobody", 42, "x".repeat(101)]) {
      expect((await asTest(db, "actions", "t-pres", { clubId, actions: [{ type: "setAi", enabled: false }], actAs })).status).toBe(400)
    }
    expect(db.clubs.get(clubId)!.version).toBe(1)
    const loaded = (await asTest(db, "load", "t-pres", undefined, { club: clubId, actAs: "p-o-doe" })).body as LoadResponse
    expect("snapshot" in loaded && loaded.snapshot.state.viewerId).toBe("p-c-pres")
  })
})

describe("test tools (DECISIONS.md §10)", () => {
  const TOOLS_ON = true
  const tool = (db: ClubDb, op: "test_reset" | "test_fresh" | "test_clock", token: string, body: unknown, tools = TOOLS_ON, now = NOW) =>
    call(db, op, token, body, undefined, now, false, tools)
  async function testClub() {
    const made = await withClub()
    made.db.clubs.get(made.clubId)!.is_test = true
    await call(made.db, "join", "t-emery", { invite: INVITE, person: "p-c-doe" })
    return made
  }
  const OPS = ["test_reset", "test_fresh", "test_clock"] as const
  const bodyFor = (clubId: string, op: (typeof OPS)[number]) => op === "test_clock" ? { clubId, date: "2026-12-10" } : { clubId }

  it("refuses every tool while PLATYPUS_TEST_TOOLS is off, even for a test club's president", async () => {
    const { db, clubId } = await testClub()
    for (const op of OPS) {
      expect(await tool(db, op, "t-pres", bodyFor(clubId, op), false)).toMatchObject({ status: 403, body: { ok: false, reason: "not_allowed" } })
    }
    // The legacy view-as switch alone does not allow them either.
    expect(await call(db, "test_reset", "t-pres", { clubId }, undefined, NOW, true, false)).toMatchObject({ status: 403, body: { reason: "not_allowed" } })
    expect(db.writes).toBe(0)
    expect(db.backups).toEqual([])
  })

  it("refuses a club that is not marked as a test club", async () => {
    const { db, clubId } = await withClub()
    for (const op of OPS) expect(await tool(db, op, "t-pres", bodyFor(clubId, op))).toMatchObject({ status: 403, body: { reason: "not_allowed" } })
    expect(db.writes).toBe(0)
    const loaded = (await call(db, "load", "t-pres", undefined, { club: clubId }, NOW, false, TOOLS_ON)).body as LoadResponse
    expect("snapshot" in loaded && loaded.snapshot).not.toHaveProperty("testTools")
    // The new switch allows member switching only in a test club.
    expect("snapshot" in loaded && loaded.snapshot).not.toHaveProperty("testViewAs")
  })

  it("refuses a member whose seat is not the president, a stranger, and a request without an account", async () => {
    const { db, clubId } = await testClub()
    for (const op of OPS) {
      expect(await tool(db, op, "t-emery", bodyFor(clubId, op))).toMatchObject({ status: 403, body: { reason: "not_allowed" } })
      expect(await tool(db, op, "t-stranger", bodyFor(clubId, op))).toMatchObject({ status: 403, body: { reason: "not_member" } })
      expect((await call(db, op, null, bodyFor(clubId, op), undefined, NOW, false, TOOLS_ON)).status).toBe(401)
    }
    expect((await tool(db, "test_reset", "t-pres", { clubId: "not-a-uuid" })).status).toBe(400)
    expect(db.writes).toBe(0)
    const emery = (await call(db, "load", "t-emery", undefined, { club: clubId }, NOW, false, TOOLS_ON)).body as LoadResponse
    expect("snapshot" in emery && emery.snapshot).not.toHaveProperty("testTools")
  })

  it("tells a test club's president the tools and member switching are allowed", async () => {
    const { db, clubId } = await testClub()
    const loaded = (await call(db, "load", "t-pres", undefined, { club: clubId }, NOW, false, TOOLS_ON)).body as LoadResponse
    expect("snapshot" in loaded && loaded.snapshot).toMatchObject({ testTools: true, testViewAs: true })
    const actingAs = (await call(db, "load", "t-pres", undefined, { club: clubId, actAs: "p-c-doe" }, NOW, false, TOOLS_ON)).body as LoadResponse
    expect("snapshot" in actingAs && actingAs.snapshot).toMatchObject({ actingAs: "p-c-doe", state: { viewerId: "p-c-doe" } })
  })

  it("reset brings the sample events and tasks back, keeps every seat, backs the club up and audits it", async () => {
    const { db, clubId } = await testClub()
    const before = db.clubs.get(clubId)!
    expect(before.state.events).toEqual([])
    const r = await tool(db, "test_reset", "t-pres", { clubId })
    expect(r.status).toBe(200)
    const snap = (r.body as TestToolResponse).snapshot
    expect(snap.version).toBe(2)
    expect(snap.state.viewerId).toBe("p-c-pres")
    expect(snap.state.events.length).toBeGreaterThan(0)
    expect(snap.state.nodes.length).toBeGreaterThan(0)
    expect(snap.state.org.inviteCode).toBe(INVITE)
    expect(snap.state.org.name).toBe("Fictional Robotics Guild")
    for (const seat of ["p-c-pres", "p-c-doe", "p-c-vpf"]) expect(snap.state.people.some(p => p.id === seat)).toBe(true)
    expect(db.backups).toEqual([{ clubId, version: 1, state: before.state, name: before.name }])
    expect(db.audits.at(-1)).toEqual({ clubId, note: { userId: "pres", personId: "p-c-pres", tool: "reset" } })
    // Both seats still load the club.
    expect((await call(db, "load", "t-emery", undefined, { club: clubId })).status).toBe(200)
  })

  it("returns the selected member's test projection while the president runs and audits the tool", async () => {
    const { db, clubId } = await testClub()
    const reply = await tool(db, "test_reset", "t-pres", { clubId, actAs: "p-c-doe" })
    expect(reply.status).toBe(200)
    const snapshot = (reply.body as TestToolResponse).snapshot
    expect(snapshot).toMatchObject({ personId: "p-c-pres", actingAs: "p-c-doe", state: { viewerId: "p-c-doe", org: { inviteCode: "" } } })
    expect(db.clubs.get(clubId)!.state.org.inviteCode).toBe(INVITE)
    expect(db.audits.at(-1)).toEqual({ clubId, note: { userId: "pres", personId: "p-c-pres", tool: "reset" } })
  })

  it("fresh empties events, tasks and contacts and keeps the people, with a backup and an audit row", async () => {
    const { db, clubId } = await testClub()
    await tool(db, "test_reset", "t-pres", { clubId })
    const sample = db.clubs.get(clubId)!.state
    expect(sample.contacts.length + sample.events.length).toBeGreaterThan(0)
    const r = await tool(db, "test_fresh", "t-pres", { clubId })
    expect(r.status).toBe(200)
    const snap = (r.body as TestToolResponse).snapshot
    expect(snap.state).toMatchObject({ events: [], nodes: [], contacts: [] })
    expect(snap.state.people.map(p => p.id).sort()).toEqual(sample.people.map(p => p.id).sort())
    expect(snap.state.org.inviteCode).toBe(INVITE)
    expect(db.backups.at(-1)).toMatchObject({ clubId, version: 2, state: sample })
    expect(db.audits.at(-1)).toEqual({ clubId, note: { userId: "pres", personId: "p-c-pres", tool: "fresh" } })
  })

  it("moves the clock forward only, at most a year, backs up and audits the date; the date stays on later loads", async () => {
    const { db, clubId } = await testClub()
    for (const date of ["2026-12-03", "2026-12-01", "2028-01-01", "2026-02-30", "soon", undefined]) {
      expect((await tool(db, "test_clock", "t-pres", { clubId, date })).status).toBe(400)
    }
    expect(db.writes).toBe(0)
    const r = await tool(db, "test_clock", "t-pres", { clubId, date: "2026-12-10" })
    expect(r.status).toBe(200)
    expect((r.body as TestToolResponse).snapshot.state.today).toBe("2026-12-10")
    expect(db.backups).toHaveLength(1)
    expect(db.backups[0].state.today).toBe(TODAY)
    expect(db.audits.at(-1)).toEqual({ clubId, note: { userId: "pres", personId: "p-c-pres", tool: "clock", date: "2026-12-10" } })
    // The real date is behind the club's date now: loading keeps the moved date.
    const loaded = (await call(db, "load", "t-pres", undefined, { club: clubId })).body as LoadResponse
    expect("snapshot" in loaded && loaded.snapshot.state.today).toBe("2026-12-10")
  })

  it("runs on the newest copy when another officer saved first, and gives up after repeated races", async () => {
    const { db, clubId } = await testClub()
    db.loseRaces = 2
    expect((await tool(db, "test_reset", "t-pres", { clubId })).status).toBe(200)
    expect(db.backups).toHaveLength(1)
    db.loseRaces = SAVE_ATTEMPTS
    expect((await tool(db, "test_fresh", "t-pres", { clubId })).body).toMatchObject({ reason: "busy" })
    expect(db.backups).toHaveLength(1)
  })
})

describe("the President's post-handover checklist", () => {
  it("saves for the legitimate successor after the transfer and redacts every other account", async () => {
    const { readyToHandOver } = await import("../test/handoverHelpers")
    const { db, clubId } = await withClub()
    expect((await call(db, "join", "t-successor", { invite: INVITE, person: "p-c-vpf" })).status).toBe(200)
    expect((await call(db, "join", "t-officer", { invite: INVITE, person: "p-c-doe" })).status).toBe(200)
    const row = db.clubs.get(clubId)!
    row.state = readyToHandOver(row.state, "c-pres", { kind: "existing", personId: "p-c-vpf" })
    const roundId = row.state.handoff!.id
    const complete = await call(db, "actions", "t-pres", { clubId, actions: [{ type: "handoffAction", action: { kind: "complete", roleId: "c-pres" } }] })
    expect((complete.body as ActionsResponse).refused).toEqual([])
    expect((complete.body as ActionsResponse).snapshot.state).not.toHaveProperty("presidentHandoffReviews")
    const tick: Action = { type: "tickPresidentHandoff", roundId, item: "teams", done: true }
    const refused = await call(db, "actions", "t-officer", { clubId, actions: [tick] })
    expect((refused.body as ActionsResponse).refused).toEqual([0])
    expect((refused.body as ActionsResponse).snapshot.state).not.toHaveProperty("presidentHandoffReviews")
    db.loseRaces = 1
    const allowed = await call(db, "actions", "t-successor", { clubId, actions: [tick] })
    expect((allowed.body as ActionsResponse).refused).toEqual([])
    const loaded = await call(db, "load", "t-successor", undefined, { club: clubId })
    expect((loaded.body as { snapshot: ClubSnapshot }).snapshot.state.presidentHandoffReviews).toEqual([{ roundId, completedOn: TODAY, checked: ["teams"] }])
    const former = await call(db, "load", "t-pres", undefined, { club: clubId })
    expect((former.body as { snapshot: ClubSnapshot }).snapshot.state).not.toHaveProperty("presidentHandoffReviews")
  })
})

describe("automatic reminder activation", () => {
  it("issues a new activation after rebuilding an automatic test club", async () => {
    const { db, clubId } = await withClub()
    db.clubs.get(clubId)!.is_test = true
    const first = db.clubs.get(clubId)!.state.org.settings.automaticReminderActivation
    expect(first).toEqual({ generation: 1, notBefore: NOW + 30_000 })
    const now = NOW + 40_000
    const rebuilt = await call(db, "test_reset", "t-pres", { clubId }, undefined, now, false, true)
    expect(rebuilt.status).toBe(200)
    expect((rebuilt.body as TestToolResponse).snapshot).toMatchObject({
      serverNow: now, state: { org: { settings: { automaticReminderActivation: { generation: 2, notBefore: now + 30_000 } } } },
    })
  })

  it("uses the server clock, rejects an old activation, and persists only one simulated digest through a race", async () => {
    const { db, clubId } = await withClub()
    const row = db.clubs.get(clubId)!
    const demo = seedDemo(undefined, "v2")
    const room = demo.nodes.find(n => n.id === "t-room")!
    row.state = reducer({
      ...demo, today: TODAY,
      org: { ...demo.org, settings: { ...demo.org.settings, reminderMode: "review_then_auto" } },
      nodes: [{ ...room, eventId: null, status: "accepted", dependsOn: [], clubDeadline: "2026-12-07", latestStart: TODAY, ownerVersion: 0 }],
      events: [], nudges: [], protocolLog: [], silenceCases: [],
    }, { type: "upgradeReminderPlan" })
    db.members[0].person_id = demo.viewerId
    const post = (actions: Action[], now: number) => call(db, "actions", "t-pres", { clubId, actions }, undefined, now)
    const enable: Action = { type: "saveClubRules", rules: { reminderMode: "auto_email" } }
    const disable: Action = { type: "saveClubRules", rules: { reminderMode: "review_then_auto" } }
    const attempt = async (preparedAt: number) => {
      const stored = db.clubs.get(clubId)!.state
      const group = planReminderDigests(stored).groups[0]
      expect(group).toBeTruthy()
      const digest = await prepareReminderDigest({ getState: () => stored, tryDispatch: () => false }, group.id, "https://preview.example.org", "automatic")
      if ("error" in digest) throw Error(digest.error)
      const action: Action = { type: "recordReminderDigests", via: "automatic", context: reminderBatchContext(stored), digests: [digest] }
      expect((await post([action], preparedAt)).body).toMatchObject({ refused: [0] })
      return action
    }

    expect((await post([enable], NOW)).body).toMatchObject({ refused: [] })
    const stale = await attempt(NOW + 29_999)
    expect(db.clubs.get(clubId)!.state.reminderRuntime!.deliveries).toEqual([])
    expect((await post([disable, enable], NOW + 30_000)).body).toMatchObject({ refused: [] })
    const current = await attempt(NOW + 59_999)
    expect((await post([stale], NOW + 60_000)).body).toMatchObject({ refused: [0] })
    db.loseRaces = 1
    const results = await Promise.all([post([current], NOW + 60_000), post([current], NOW + 60_000)])
    expect(results.map(result => (result.body as ActionsResponse).refused.length).sort()).toEqual([0, 1])
    expect(db.clubs.get(clubId)!.state.reminderRuntime!.deliveries).toMatchObject([{ outcome: "simulated", via: "automatic" }])
  })
})

describe("club lead backup (GET /club-export)", () => {
  const rows = (clubId: string, count: number) => Array.from({ length: count }, (_, i) => ({
    club_id: clubId, actor_user_id: "secret-account", created_at: new Date(Date.UTC(2026, 11, 1) + i * 1000).toISOString(),
    kind: i === 0 ? "club_created" : "actions_saved", person_id: "p-c-pres", detail: i === 0 ? {} : { from: i, to: i + 1, actions: ["saveProfile"] },
  }))
  class ExportDb extends FakeDb {
    history: ReturnType<typeof rows> = []
    async clubExportRecords(clubId: string): Promise<ClubExportRecords> {
      return { createdAt: "2026-12-01T00:00:00.000Z", accountEmails: true, members: this.members.filter(m => m.club_id === clubId)
        .map(m => ({ personId: m.person_id, isAdmin: m.is_admin, joinedAt: "2026-12-01T00:00:00.000Z", accountEmail: `${m.user_id}@example.test` })) }
    }
    async clubHistory(clubId: string, offset: number) {
      return this.history.filter(row => row.club_id === clubId).slice(offset, offset + CLUB_HISTORY_PAGE)
        .map(({ created_at, kind, person_id, detail }) => ({ created_at, kind, person_id, detail }))
    }
  }
  async function exportClub() {
    const db = new ExportDb()
    const created = await call(db, "create", "t-pres", { action: setup() })
    const clubId = (created.body as { snapshot: ClubSnapshot }).snapshot.clubId
    await call(db, "join", "t-casey", { invite: INVITE, person: "p-c-vpf" })
    await call(db, "join", "t-emery", { invite: INVITE, person: "p-c-doe" })
    const row = db.clubs.get(clubId)!
    const node = { ...seedDemo().nodes[0], id: "backup-task", ownerId: "p-c-doe", status: "doing" as const }
    const file = { id: "evidence", name: "evidence.txt", size: 11, dataUrl: "data:application/octet-stream;base64,U0VDUkVULUZJTEU=" }
    row.state = {
      ...row.state,
      people: row.state.people.map(person => person.id === "p-c-doe"
        ? { ...person, phone: "555-0100", calendarLink: "https://calendar.example.test/secret-feed", careerGoal: "Private career goal" } : person),
      nodes: [...row.state.nodes, { ...node, taskWork: { version: 1, revision: 2, files: [file],
        drafts: [{ authorId: "p-c-doe", details: "Unsent private draft", attachmentIds: [], savedOn: TODAY }],
        submissions: [{ id: "s1", authorId: "p-c-doe", details: "Shared submission", attachmentIds: [file.id], savedOn: TODAY, ownerVersion: 0 }] } }],
      cheers: { cheers: [
        { id: "ch-1", fromId: "p-c-vpf", toIds: ["p-c-doe"], points: 2, note: "Secret cheer between two officers", card: "star", on: TODAY, seenBy: [] },
        { id: "ch-2", fromId: "p-c-doe", toIds: ["p-c-pres"], points: 1, note: "Thanks for the help with the room", card: "thanks", on: TODAY, seenBy: [] },
      ] },
      officerGrants: [{ id: "g1", nodeId: node.id, ownerId: "p-c-doe", ownerVersion: 0, issuedOn: TODAY, expiresOn: TODAY, signature: "secret-signature", usedOn: null }],
      demoLinkKey: "secret-link-key",
    } as DemoState
    db.history = rows(clubId, 2 * CLUB_HISTORY_PAGE + 50)
    return { db, clubId }
  }

  it("lets the president download the whole club with contacts, task states, settings and members", async () => {
    const { db, clubId } = await exportClub()
    const reply = await call(db, "club_export", "t-pres", undefined, { club: clubId })
    expect(reply.status).toBe(200)
    const data = (reply.body as ClubExportResponse).export as Record<string, any>
    expect(data).toMatchObject({ format: "platypus-club-export", formatVersion: 1, exportedBy: "p-c-pres",
      club: { id: clubId, name: "Fictional Robotics Guild", timezone: "America/Phoenix", createdAt: "2026-12-01T00:00:00.000Z" } })
    expect(data.state.people.find((p: { id: string }) => p.id === "p-c-doe")).toMatchObject({ email: expect.stringContaining("@"), phone: "555-0100", calendarLink: "[omitted]" })
    expect(data.state.nodes.find((n: { id: string }) => n.id === "backup-task")).toMatchObject({ status: "doing",
      taskWork: { drafts: [], submissions: [{ details: "Shared submission" }], files: [{ id: "evidence", name: "evidence.txt", contentOmitted: true }] } })
    expect(data.state.org.settings).toBeTruthy()
    expect(data.members).toEqual(expect.arrayContaining([expect.objectContaining({ personId: "p-c-doe", accountEmail: "emery@example.test" })]))
    expect(data.state.cheers.cheers.map((c: { id: string }) => c.id)).toEqual(["ch-2"])
    expect(data.state.officerGrants[0].signature).toBe("[omitted]")
    const encoded = JSON.stringify(data)
    for (const secret of [INVITE, "secret-link-key", "secret-feed", "Private career goal", "Unsent private draft", "U0VDUkVULUZJTEU",
      "Secret cheer between two officers", "secret-signature", "secret-account", "actor_user_id", "actionReceipts"]) expect(encoded).not.toContain(secret)
    expect(data.history).toMatchObject({ complete: false, next: CLUB_HISTORY_PAGE })
    expect(data.history.entries[0]).toEqual({ at: "2026-12-01T00:00:00.000Z", kind: "club_created", personId: "p-c-pres", detail: {} })
  })

  it("cuts the signatures out of saved task links and shows an assistant change's Undo copy as the tasks are shown", async () => {
    const { db, clubId } = await exportClub()
    const row = db.clubs.get(clubId)!
    const signature = "ab".repeat(32)
    const link = `https://platypus.example.test/#/events?node=backup-task&access=11111111-2222-4333-8444-555555555555.${signature}`
    const task = row.state.nodes.find(node => node.id === "backup-task")!
    row.state = {
      ...row.state,
      nudges: [{ id: "nudge-1", nodeId: "backup-task", channel: "email", text: `Open the task: ${link}`, sentBy: "p-c-pres", sentOn: TODAY, response: null }],
      changeSets: [{ id: "change-1", sentence: "Moved a task", ops: [], status: "applied", auto: true, before: { nodes: [task], contacts: [] } }],
    } as DemoState
    const data = ((await call(db, "club_export", "t-pres", undefined, { club: clubId })).body as ClubExportResponse).export as Record<string, any>
    const encoded = JSON.stringify(data)
    expect(encoded).not.toContain(signature)
    expect(data.state.nudges[0].text).toContain("access=11111111-2222-4333-8444-555555555555.[omitted]")
    expect(data.state.changeSets[0].before.nodes[0].taskWork).toMatchObject({ drafts: [], files: [{ id: "evidence", contentOmitted: true }] })
    for (const secret of ["Unsent private draft", "U0VDUkVULUZJTEU"]) expect(encoded).not.toContain(secret)
  })

  it("pages the full history oldest first and the browser joins every page", async () => {
    const { db, clubId } = await exportClub()
    const reader = {
      first: async () => (await call(db, "club_export", "t-pres", undefined, { club: clubId })).body as ClubExportResponse,
      page: async (offset: number) => (await call(db, "club_export", "t-pres", undefined, { club: clubId, history: String(offset) })).body as ClubHistoryPage,
    }
    const backup = await readClubBackup(() => reader) as Record<string, any>
    expect(backup.history.complete).toBe(true)
    expect(backup.history.count).toBe(2 * CLUB_HISTORY_PAGE + 50)
    const times = backup.history.entries.map((entry: { at: string }) => entry.at)
    expect(times).toEqual([...times].sort())
    expect(backup.history.entries.at(-1).detail).toEqual({ from: 2049, to: 2050, actions: ["saveProfile"] })
    expect(await readClubBackup(() => ({ ...reader, page: async () => { throw new Error("offline") } }))).toBeNull()
  })

  it("refuses anyone who is not a club lead, test-mode acting as, and other clubs", async () => {
    const { db, clubId } = await exportClub()
    expect((await call(db, "club_export", "t-casey", undefined, { club: clubId })).body).toMatchObject({ ok: false, reason: "lead_only" })
    expect((await call(db, "club_export", "t-emery", undefined, { club: clubId, history: "0" })).body).toMatchObject({ ok: false, reason: "lead_only" })
    expect((await call(db, "club_export", "t-stranger", undefined, { club: clubId })).body).toMatchObject({ ok: false, reason: "not_member" })
    expect((await call(db, "club_export", "t-pres", undefined, { club: clubId, actAs: "p-c-doe" })).status).toBe(400)
    expect((await call(db, "club_export", "t-pres", undefined, { club: clubId, history: "-1" })).status).toBe(400)
    expect((await call(db, "club_export", null, undefined, { club: clubId })).status).toBe(401)
  })
})
