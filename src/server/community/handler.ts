import type { ClubDb, Reply } from "../handler"
import type { PlaybookCategory } from "../../data/types"
import { PLAYBOOK_CATEGORIES, playbookOf } from "../../data/playbook"
import { importPresident, importTextProblem, safeImportText } from "../playbookImport/model"
import {
  COMMUNITY_DAILY_LIMIT, COMMUNITY_PENDING_LIMIT, COMMUNITY_READ_LIMIT,
  type CommunityEntry, type CommunityOverview, type CommunityReviewItem, type CommunityStatus, type CommunitySubmission,
} from "./contract"

/**
 * /api/club/playbook-community: the shared ASU community library (src/data/community.ts).
 *   GET  ?club=<id>                                   approved entries, the club's own submissions, and for an admin the review list
 *   POST { op: "submit", clubId, answerId }           the club's current President submits one of the club's saved answers
 *   POST { op: "review", clubId, id, decision }       a community admin approves or declines a waiting submission
 * The submitted text is read from the club's saved Playbook, never from the request, so a submission is always what the club
 * stored. Contact details are masked and text that looks like a secret or research material is refused, as for imports.
 */

export interface StoredCommunityEntry {
  id: string
  club_id: string | null
  club_name: string
  person_id: string
  answer_id: string
  question_id: string
  community_id: string | null
  category: PlaybookCategory
  question: string
  answer: string
  status: CommunityStatus
  created_at: string
  reviewed_at: string | null
}
export type NewCommunityEntry = Pick<StoredCommunityEntry, "club_id" | "club_name" | "person_id" | "answer_id" | "question_id"
  | "community_id" | "category" | "question" | "answer"> & { submitted_by: string }
export type ApprovedCommunityRow = Pick<StoredCommunityEntry, "id" | "category" | "question" | "answer" | "community_id" | "created_at" | "reviewed_at">

export interface CommunityDb {
  club: Pick<ClubDb, "userFromToken" | "membership" | "loadClub">
  isAdmin(userId: string): Promise<boolean>
  approved(limit: number, signal?: AbortSignal): Promise<ApprovedCommunityRow[]>
  pending(limit: number): Promise<StoredCommunityEntry[]>
  clubEntries(clubId: string): Promise<Pick<StoredCommunityEntry, "answer_id" | "status">[]>
  counts(clubId: string, since: string): Promise<{ pending: number; recent: number }>
  /** "exists": this club already submitted this answer. */
  insert(entry: NewCommunityEntry): Promise<"ok" | "exists">
  /** False when the entry is missing or no longer waiting. */
  review(id: string, status: "approved" | "declined", adminId: string, at: string): Promise<boolean>
}

export interface CommunityRequest { method: string; token: string | null; body?: unknown; query?: URLSearchParams; now: number }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const ANSWER_ID = /^[\w-]{1,100}$/
const UNIVERSAL = new Set<string>(PLAYBOOK_CATEGORIES.map(c => c.id))
const REVIEW_LIMIT = 100

const failed = (status: number, reason: string, message: string): Reply => ({ status, body: { ok: false, reason, message } })
const ok = (body: object): Reply => ({ status: 200, body: { ok: true, ...body } })
const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}
const day = (iso: string | null) => (iso ?? "").slice(0, 10)

const entryOf = (row: ApprovedCommunityRow): CommunityEntry => ({
  id: row.id, category: row.category, question: row.question, answer: row.answer,
  ...(row.community_id ? { communityId: row.community_id } : {}), approvedOn: day(row.reviewed_at ?? row.created_at),
})
const reviewOf = (row: StoredCommunityEntry): CommunityReviewItem => ({
  id: row.id, clubName: row.club_name, category: row.category, question: row.question, answer: row.answer,
  ...(row.community_id ? { communityId: row.community_id } : {}), submittedOn: day(row.created_at),
})

export async function readApprovedCommunity(db: Pick<CommunityDb, "approved">, signal?: AbortSignal): Promise<CommunityEntry[]> {
  return (await db.approved(COMMUNITY_READ_LIMIT, signal)).map(entryOf)
}

export async function handleCommunity(req: CommunityRequest, db: CommunityDb): Promise<Reply> {
  const actor = req.token ? await db.club.userFromToken(req.token) : null
  if (!actor) return failed(401, "signin", "Sign in to use the community library.")
  const body = record(req.body)
  const clubId = req.method === "GET" ? req.query?.get("club") : body.clubId
  if (typeof clubId !== "string" || !UUID.test(clubId)) return failed(400, "invalid", "Choose a club.")
  const member = await db.club.membership(actor.id, clubId)
  if (!member) return failed(403, "not_member", "Only members of a club can use the community library.")

  if (req.method === "GET") {
    const admin = await db.isAdmin(actor.id)
    const [approved, own, waiting] = await Promise.all([
      readApprovedCommunity(db), db.clubEntries(clubId), admin ? db.pending(REVIEW_LIMIT) : Promise.resolve([]),
    ])
    const overview: CommunityOverview = {
      ok: true, entries: approved, admin,
      mine: own.map((row): CommunitySubmission => ({ answerId: row.answer_id, status: row.status })),
      ...(admin ? { review: waiting.map(reviewOf) } : {}),
    }
    return ok(overview)
  }
  if (req.method !== "POST") return failed(405, "invalid", "Use GET or POST.")

  if (body.op === "review") {
    if (!await db.isAdmin(actor.id)) return failed(403, "not_allowed", "Only a community admin can review submissions.")
    const id = typeof body.id === "string" && UUID.test(body.id) ? body.id : null
    const decision = body.decision === "approve" ? "approved" : body.decision === "decline" ? "declined" : null
    if (!id || !decision) return failed(400, "invalid", "Choose a submission and approve or decline it.")
    if (!await db.review(id, decision, actor.id, new Date(req.now).toISOString())) {
      return failed(409, "conflict", "This submission was already reviewed or no longer exists.")
    }
    return ok({ id, status: decision })
  }

  if (body.op !== "submit") return failed(400, "invalid", "Unknown request.")
  const answerId = typeof body.answerId === "string" && ANSWER_ID.test(body.answerId) ? body.answerId : null
  if (!answerId) return failed(400, "invalid", "Choose an answer to submit.")
  const row = await db.club.loadClub(clubId)
  if (!row || !importPresident(row.state, member.person_id)) return failed(403, "not_allowed", "Only the current President can submit to the community library.")
  const playbook = playbookOf(row.state)
  const answer = playbook.answers.find(a => a.id === answerId)
  const question = answer && playbook.questions.find(q => q.id === answer.questionId && !q.mergedInto)
  if (!answer || !question || answer.kind === "rule" || answer.status !== "active") {
    return failed(404, "not_found", "Save the answer in your Playbook first, then submit it.")
  }
  if (answer.share !== "pending") return failed(409, "not_marked", "Mark the answer for the community library first.")
  if (!UNIVERSAL.has(question.category)) return failed(400, "invalid", "Pick one of the seven shared categories for this question.")
  const problem = importTextProblem(`${question.text}\n${answer.text}`)
  if (problem) return failed(400, "invalid", problem)

  const counts = await db.counts(clubId, new Date(req.now - 86_400_000).toISOString())
  if (counts.pending >= COMMUNITY_PENDING_LIMIT || counts.recent >= COMMUNITY_DAILY_LIMIT) {
    return failed(429, "quota", "Your club has sent many answers for review. Try again after an admin reviews them.")
  }
  const outcome = await db.insert({
    club_id: clubId, club_name: row.name.slice(0, 200) || "ASU club", submitted_by: actor.id, person_id: member.person_id,
    answer_id: answer.id, question_id: question.id, community_id: question.communityId ?? null,
    category: question.category as PlaybookCategory,
    question: safeImportText(question.text).slice(0, 100), answer: safeImportText(answer.text).slice(0, 400),
  })
  return ok({ answerId: answer.id, status: "pending", repeated: outcome === "exists" })
}
