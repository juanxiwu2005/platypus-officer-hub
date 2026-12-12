import type { Reply, ClubDb, ClubRow } from "../handler"
import { dateIn } from "../core"
import { handoffSourceLinks } from "../../lib/playbookSourceLinks"
import { sameJson } from "../../lib/sameJson"
import type { DemoState } from "../../data/types"
import { IMPORT_FILE_BYTES, IMPORT_MAX_CANDIDATES, IMPORT_TEXT_CHARACTERS, type ImportBatch, type ImportCandidate, type ImportDispatchTicket, type ImportStatus, type ImportSummary } from "./contract"
import { importOfficer, importPresident, importTextProblem, publishExperienceBatch, withdrawExperienceBatch, type ImportReceipt } from "./model"

export const IMPORT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export const IMPORT_MAX_ATTEMPTS = 3
export const IMPORT_LEASE_MS = 16 * 60_000
const IMPORT_DISPATCH_GRACE_MS = 65_000
export type OriginalMime = "text/plain" | "application/pdf" | "application/msword" | "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
export interface Original { name: string; mime: OriginalMime; bytes: Uint8Array }

type PublicationReceipt = ImportReceipt & { selectionDigest: string }

export interface StoredImport {
  club_id: string
  id: string
  person_id: string
  actor_id: string
  name: string
  mime: OriginalMime
  sha256: string
  archive_ready: boolean
  status: ImportStatus
  candidates: ImportCandidate[]
  receipt: PublicationReceipt | null
  input_revision: number
  attempts: number
  error: string | null
  created_at: string
  updated_at: string
}
export type StoredImportSummary = Pick<StoredImport, "id" | "name" | "status" | "created_at" | "updated_at" | "attempts" | "archive_ready" | "error" | "actor_id"> & { published_count?: number | null }
export type ImportPatch = Partial<Pick<StoredImport, "archive_ready" | "status" | "candidates" | "attempts" | "error">>
export type NewImport = Pick<StoredImport, "club_id" | "id" | "person_id" | "name" | "mime" | "sha256">

export interface ImportDb {
  club: Pick<ClubDb, "userFromToken" | "membership" | "loadClub">
  load(clubId: string, id: string): Promise<StoredImport | null>
  list(clubId: string, ownerId?: string): Promise<StoredImportSummary[]>
  reserve(input: NewImport, actor: string, clubVersion: number): Promise<"ok" | "exists" | "quota" | "busy">
  update(item: StoredImport, patch: ImportPatch): Promise<StoredImport | null>
  commit(item: StoredImport, status: "published" | "withdrawn", receipt: PublicationReceipt | null, state: DemoState, row: ClubRow, actor: string, personId: string): Promise<boolean>
  archive(item: StoredImport, original: Original): Promise<void>
  originalUrl(item: StoredImport): Promise<string>
}

export interface ImportServices {
  db: ImportDb
  readDrive(url: unknown, accessToken: unknown): Promise<Original>
  queue(club: string, id: string, revision: number): Promise<ImportDispatchTicket | void>
  digest(source: Uint8Array): Promise<string>
}

export class ImportProblem extends Error {
  constructor(message: string, readonly status = 400, readonly reason = "invalid") { super(message) }
}

const invalid = (message: string) => new ImportProblem(message)
const failed = (status: number, reason: string, message: string, conflicts?: string[]): Reply =>
  ({ status, body: { ok: false, reason, message, ...(conflicts ? { conflicts } : {}) } })
const ok = (body: object): Reply => ({ status: 200, body: { ok: true, ...body } })
const idOf = (value: unknown): string | null => typeof value === "string" && IMPORT_ID.test(value) ? value : null
const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}
/** Ignore wire key order and outer whitespace when identifying an exact publication retry. */
function publicationPayload(value: unknown): string | null {
  if (!Array.isArray(value) || !value.length || value.length > IMPORT_MAX_CANDIDATES) return null
  const selections = value.map(record).map(({ id, question, category, experience, questionId, sourceLinks }) => {
    if (typeof id !== "string" || typeof question !== "string" || typeof category !== "string" || typeof experience !== "string"
      || (questionId !== undefined && typeof questionId !== "string")) return null
    const links = handoffSourceLinks(sourceLinks)
    if (sourceLinks !== undefined && !sameJson(sourceLinks, links)) return null
    return { id, question: question.trim(), category, experience: experience.trim(), questionId, ...(links.length ? { sourceLinks: links } : {}) }
  })
  return selections.some(item => !item) ? null : JSON.stringify(selections)
}

const elapsed = (item: StoredImportSummary, now: number) => now - Date.parse(item.updated_at)
const stalled = (item: StoredImportSummary, now: number) => item.status === "processing" && elapsed(item, now) >= IMPORT_LEASE_MS
const retryable = (item: StoredImportSummary, now: number) => item.archive_ready && item.attempts < IMPORT_MAX_ATTEMPTS
  && (item.status === "failed" || stalled(item, now) || (item.status === "staged" && elapsed(item, now) >= IMPORT_DISPATCH_GRACE_MS))

function summary(item: StoredImport | StoredImportSummary, now: number): ImportSummary {
  const exhausted = stalled(item, now) && item.attempts >= IMPORT_MAX_ATTEMPTS
  const publishedCount = item.status === "published" ? ("receipt" in item ? item.receipt?.answers.length : item.published_count) : null
  const error = exhausted ? "This import reached its extraction retry limit." : item.error
  return { id: item.id, name: item.name, status: exhausted ? "failed" : item.status, createdOn: item.created_at,
    archiveReady: item.archive_ready, retryable: retryable(item, now), ...(error ? { error } : {}), ...(publishedCount == null ? {} : { publishedCount }) }
}
const batch = (item: StoredImport, now: number, actorId: string): ImportBatch => ({
  ...summary(item, now), candidates: item.candidates, canResubmit: !item.archive_ready && item.actor_id === actorId,
})

const fileName = (raw: unknown, fallback: string, maximum = 120) => {
  if (typeof raw !== "string") return fallback
  return raw.normalize("NFKC").replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069/\\]/g, " ").trim().slice(0, maximum) || fallback
}

const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d]
const ZIP = [0x50, 0x4b, 0x03, 0x04]
const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]
const magic = (bytes: Uint8Array, prefix: number[]) => prefix.every((item, index) => bytes[index] === item)

export function importFile(name: unknown, bytes: Uint8Array): Original {
  if (!bytes.length || bytes.length > IMPORT_FILE_BYTES) throw invalid("Choose a file of up to 3 MB.")
  const raw = typeof name === "string" ? name.trim() : ""
  const type = raw.toLowerCase().match(/\.(pdf|docx|doc)$/)?.[1]
  const filename = type ? `${fileName(raw.slice(0, -(type.length + 1)), "Handoff document", 119 - type.length)}.${type}` : "Handoff document"
  if (type === "pdf" && magic(bytes, PDF)) return { name: filename, bytes, mime: "application/pdf" }
  if (type === "docx" && magic(bytes, ZIP)) return { name: filename, bytes, mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }
  if (type === "doc" && magic(bytes, OLE)) return { name: filename, bytes, mime: "application/msword" }
  throw invalid("Choose a readable PDF, Word (.doc), or Word (.docx) file.")
}

export function importText(name: unknown, text: unknown): Original {
  if (typeof text !== "string" || text.trim().length < 25 || text.length > IMPORT_TEXT_CHARACTERS) throw invalid("Add between 25 and 60,000 characters of handoff text.")
  const problem = importTextProblem(text)
  if (problem) throw invalid(problem)
  return { name: fileName(name, "Pasted handoff notes"), mime: "text/plain", bytes: new TextEncoder().encode(text) }
}

async function fromWire(source: unknown, services: ImportServices): Promise<Original> {
  const fields = record(source)
  if (fields.kind === "text") return importText(fields.name, fields.text)
  if (fields.kind === "drive") return services.readDrive(fields.url, fields.accessToken)
  const base64 = fields.contentBase64
  if (fields.kind !== "file" || typeof base64 !== "string" || base64.length > Math.ceil(IMPORT_FILE_BYTES / 3) * 4
    || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64) || base64.length % 4 !== 0) throw invalid("Choose a PDF or Word file of up to 3 MB.")
  const raw = atob(base64)
  return importFile(fields.name, Uint8Array.from(raw, char => char.charCodeAt(0)))
}

export interface ImportRequest { method: "GET" | "POST"; token: string | null; query: URLSearchParams; body?: unknown; now: number }

export async function handlePlaybookImport(req: ImportRequest, services: ImportServices): Promise<Reply> {
  const { db } = services
  const actor = req.token ? await db.club.userFromToken(req.token) : null
  if (!actor) return failed(401, "signin", "Sign in to import handoff documents.")
  const body = record(req.body)
  const clubId = idOf(req.method === "GET" ? req.query.get("club") : body.clubId)
  const id = idOf(req.method === "GET" ? req.query.get("id") : body.id)
  if (!clubId || (!id && (req.method === "POST" || req.query.has("original") || req.query.has("id")))) return failed(400, "invalid", "The import request was invalid.")
  const member = await db.club.membership(actor.id, clubId)
  const row = member ? await db.club.loadClub(clubId) : null
  if (!member || !row || !importOfficer(row.state, member.person_id)) return failed(403, "not_member", "Only current members of this club can view or submit imports.")
  const personId = member.person_id
  const canPublish = importPresident(row.state, personId)
  const result = (item: StoredImport, dispatch?: ImportDispatchTicket) =>
    ok({ batch: batch(item, req.now, actor.id), canPublish, ...(dispatch ? { dispatch } : {}) })
  const resultForDispatch = async (item: StoredImport) => {
    if (item.status !== "staged") return result(item)
    try {
      const dispatch = await services.queue(item.club_id, item.id, item.input_revision)
      return result(item, dispatch ?? undefined)
    } catch {
      const failed = await db.update(item, { status: "failed", error: "Processing could not start. Retry the import." }) ?? await db.load(item.club_id, item.id)
      return result(failed ?? item)
    }
  }
  if (req.method === "GET" && !id) return ok({
    imports: (await db.list(clubId, canPublish ? undefined : actor.id)).filter(item => canPublish || item.actor_id === actor.id).map(item => summary(item, req.now)), canPublish,
  })
  if (!id) return failed(400, "invalid", "Choose an import.")
  const item = await db.load(clubId, id)
  const visible = item && (canPublish || item.actor_id === actor.id)
  if (req.method === "GET") {
    if (!visible || !item) return failed(404, "not_found", "That import was not found.")
    if (req.query.get("original") === "1") {
      if (!item.archive_ready) return failed(404, "not_found", "The original is not available yet.")
      return ok({ url: await db.originalUrl(item) })
    }
    return result(item)
  }

  if (body.op === "submit") {
    if (body.approved !== true) return failed(400, "invalid", "Confirm that the source is approved club material.")
    if (item && item.actor_id !== actor.id) return failed(409, "conflict", "Choose a new import ID.")
    if (item?.archive_ready) return resultForDispatch(item)
    try {
      const original = await fromWire(body.source, services), checksum = await services.digest(original.bytes)
      if (!item) {
        const reserve = await db.reserve({ club_id: clubId, id, person_id: personId, name: original.name, mime: original.mime, sha256: checksum }, actor.id, row.version)
        if (reserve === "busy") return failed(409, "busy", "The club changed. Try submitting again.")
        if (reserve === "quota") return failed(429, "quota", "This club has reached its handoff import limit.")
      }
      const current = await db.load(clubId, id)
      if (!current || current.actor_id !== actor.id || current.sha256 !== checksum) return failed(409, "conflict", "That import already has a different original.")
      if (current.archive_ready) return resultForDispatch(current)
      await db.archive(current, original)
      const saved = await db.update(current, { archive_ready: true, status: "staged", error: null }) ?? await db.load(clubId, id)
      if (!saved?.archive_ready) return failed(409, "busy", "The upload is still saving. Try again.")
      return resultForDispatch(saved)
    } catch (error) {
      if (error instanceof ImportProblem) return failed(error.status, error.reason, error.message)
      throw error
    }
  }

  if (!visible || !item) return failed(404, "not_found", "That import was not found.")
  if (body.op === "retry") {
    if (!item.archive_ready) return failed(409, "missing_original", "Upload the original again before retrying.")
    if (item.status === "review" || item.status === "published" || item.status === "withdrawn") return result(item)
    if (item.attempts >= IMPORT_MAX_ATTEMPTS) return failed(409, "limit", "This import reached its extraction retry limit.")
    if (!retryable(item, req.now)) return result(item)
    const retry = await db.update(item, { status: "staged", candidates: [], error: null })
    if (!retry) return failed(409, "busy", "The import changed. Open it again.")
    return resultForDispatch(retry)
  }

  if (body.op !== "publish" && body.op !== "undo") return failed(400, "invalid", "Choose a valid import action.")
  if (!canPublish) return failed(403, "not_allowed", "Only the President can publish or undo an import.")
  const selection = publicationPayload(body.candidates)
  const selectionDigest = body.op === "publish" && selection ? await services.digest(new TextEncoder().encode(selection)) : null
  for (let attempt = 0; attempt < 4; attempt++) {
    const live = attempt ? await db.load(clubId, id) : item
    const current = attempt ? await db.club.loadClub(clubId) : row
    if (!current || !live || !importPresident(current.state, personId)) return failed(403, "not_allowed", "Only the current President can publish or undo an import.")
    if (body.op === "publish") {
      if (live.status === "published") {
        if (selectionDigest && selectionDigest === live.receipt?.selectionDigest) return result(live)
        return failed(409, "publication_changed", "This import was already published with a different selection. Reopen it in Import history.")
      }
      if (live.status !== "review" || !live.archive_ready) return failed(409, "not_ready", "This import is not ready to publish.")
      const publication = publishExperienceBatch(current.state, personId, dateIn(current.timezone, req.now), id, live.candidates, body.candidates)
      if ("error" in publication) return failed(409, "conflict", publication.error)
      if (!selectionDigest) return failed(409, "conflict", "Review each selected experience before publishing.")
      const receipt = { ...publication.receipt, selectionDigest }
      if (await db.commit(live, "published", receipt, publication.state, current, actor.id, personId)) {
        return result({ ...live, status: "published", receipt })
      }
    } else {
      if (live.status === "withdrawn") return result(live)
      if (live.status !== "published" || !live.receipt) return failed(409, "not_ready", "This import has not been published.")
      const withdrawal = withdrawExperienceBatch(current.state, personId, live.receipt)
      if ("conflicts" in withdrawal) return failed(409, "conflict", "Some experiences were edited after import. Review these items in Playbook before withdrawing the batch.", withdrawal.conflicts)
      if (await db.commit(live, "withdrawn", null, withdrawal.state, current, actor.id, personId)) {
        return result({ ...live, status: "withdrawn", receipt: null })
      }
    }
  }
  return failed(409, "busy", "The club changed while saving. Try again.")
}
