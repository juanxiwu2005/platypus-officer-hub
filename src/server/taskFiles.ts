import { createHash } from "node:crypto"
import { isOfficer, isPresident } from "../data/permissions"
import type { DemoState, Node } from "../data/types"
import { sameJson } from "../lib/sameJson"
import { TASK_FILE_UUID, type SharedTaskAttachment, type TaskAttachment } from "../taskDetails/contracts"
import { taskWork, validAttachment } from "../taskDetails/data"
import { taskSubmissionEvidence } from "../taskDetails/memberWork"
import type { ClubDb } from "./handler"

export type TaskFileRow = {
  club_id: string
  id: string
  node_id: string
  actor_user_id: string
  person_id: string
  owner_id: string
  owner_version: number
  name: string
  size: number
  sha256: string
  status: "uploading" | "ready" | "attached" | "expired"
  expires_at: string
}

export type ReserveTaskFile = { outcome: "reserved" | "existing"; row: TaskFileRow } | { outcome: "quota" | "busy" | "invalid" }

export interface TaskFilesDb {
  reserve(file: Omit<TaskFileRow, "status" | "expires_at">, clubVersion: number): Promise<ReserveTaskFile>
  upload(file: TaskFileRow, content: Uint8Array): Promise<void>
  ready(file: TaskFileRow): Promise<boolean>
  load(clubId: string, ids: string[]): Promise<TaskFileRow[]>
  download(file: TaskFileRow): Promise<Uint8Array>
}

export const taskFileDigest = (content: Uint8Array) => createHash("sha256").update(content).digest("hex")
export const taskFileRef = (file: Pick<TaskFileRow, "id" | "name" | "size">): SharedTaskAttachment =>
  ({ id: file.id, name: file.name, size: file.size, storage: "club" })

function canUpload(state: DemoState, personId: string, node: Node): boolean {
  const person = state.people.find(p => p.id === personId)
  return !!person && isOfficer(person) && !!node.ownerId && node.status !== "unclaimed"
    && (node.ownerId === personId || isPresident(state, personId))
}

export function allowsStagedTaskFile(file: TaskFileRow, node: Node, attachment: TaskAttachment, userId: string, seat: string, now: number): boolean {
  return file.status === "ready" && Date.parse(file.expires_at) > now && file.actor_user_id === userId
    && file.person_id === seat && file.node_id === node.id && file.owner_id === node.ownerId
    && file.owner_version === (node.ownerVersion ?? 0) && sameJson(taskFileRef(file), attachment)
}

export function requestedTaskFiles(actions: readonly { type: string }[]): string[] {
  const ids = new Set<string>()
  for (const action of actions) {
    if (action.type !== "saveTaskWork") continue
    const files = (action as { input?: { attachments?: unknown } }).input?.attachments
    if (!Array.isArray(files) || files.length > 3) continue
    for (const file of files) if (validAttachment(file) && file.storage === "club") ids.add(file.id)
  }
  return [...ids]
}

type Reply = { status: number; body: unknown; download: true } | { status: number; body: unknown; download?: false }
const fail = (status: number, reason: string, message: string): Reply => ({ status, body: { ok: false, reason, message } })
const notAvailable = () => fail(404, "invalid", "This task file is unavailable.")
const notAllowed = () => fail(403, "not_allowed", "Your seat cannot upload files for this task.")
const invalid = () => fail(400, "invalid", "Choose a supported nonempty file up to 2 MB.")

export async function handleTaskFile({ token, query, content, name = "" }: { token: string | null; query: URLSearchParams; content?: Uint8Array; name?: string }, db: ClubDb): Promise<Reply> {
  const storage = db.taskFiles
  if (!storage) return fail(503, "unavailable", "Shared task files are not enabled.")
  const account = token && await db.userFromToken(token)
  if (!account) return fail(401, "signin", "Sign in again to continue.")
  const clubId = query.get("club") ?? "", id = query.get("id") ?? "", nodeId = query.get("node") ?? ""
  if (!TASK_FILE_UUID.test(clubId) || !TASK_FILE_UUID.test(id) || !nodeId || nodeId.length > 200 || query.has("actAs")) return notAvailable()
  // Read membership and data together when supported, so a seat change takes effect on subsequent requests.
  const result = db.bootstrapMemberships ? (await db.bootstrapMemberships(account.id)).find(row => row.club_id === clubId) : undefined
  const bound = db.bootstrapMemberships ? result : await db.membership(account.id, clubId)
  const club = db.bootstrapMemberships ? result?.club : bound && await db.loadClub(clubId)
  if (!bound || !club) return notAvailable()
  const person = club.state.people.find(p => p.id === bound.person_id)
  const node = club.state.nodes.find(n => n.id === nodeId)
  if (!person || person.accountSetup === "member" || (account.verifiedEmail && !person.setupCompletedOn) || !node) return notAvailable()

  if (content === undefined) {
    const evidence = taskSubmissionEvidence(node, person, bound.person_id)
    if (!evidence?.submissions.some(record => record.attachmentIds.includes(id))) return notAvailable()
    const link = evidence.work.files.find(file => file.id === id && file.storage === "club")
    if (!link) return notAvailable()
    const [file] = await storage.load(clubId, [id])
    if (!file || file.status !== "attached" || file.node_id !== nodeId || !sameJson(link, taskFileRef(file))) return notAvailable()
    const bytes = await storage.download(file)
    if (bytes.byteLength !== file.size || taskFileDigest(bytes) !== file.sha256) return notAvailable()
    return { status: 200, body: bytes, download: true }
  }

  if (!db.taskFileUploads) return fail(503, "unavailable", "New task file uploads are paused.")
  if (!taskWork(node)) return notAvailable()
  if (!canUpload(club.state, person.id, node)) return notAllowed()
  const ownerVersion = query.get("ownerVersion")
  if (ownerVersion !== String(node.ownerVersion ?? 0)) return fail(409, "busy", "The assignment changed. Reload the task and try again.")
  if (!validAttachment({ id, name, size: content.byteLength, storage: "club" }) || /[\\/\x00-\x1f\x7f]/.test(name) || !matchesFile(name, content)) return invalid()
  const staged = await storage.reserve({
    club_id: clubId, id, node_id: nodeId, actor_user_id: account.id, person_id: person.id, owner_id: node.ownerId!,
    owner_version: node.ownerVersion ?? 0, name, size: content.byteLength, sha256: taskFileDigest(content),
  }, club.version)
  if (staged.outcome === "busy") return fail(409, "busy", "The task changed. Reload it and try again.")
  if (staged.outcome === "quota") return fail(429, "invalid", "The daily upload limit has been reached. Try again later.")
  if (!("row" in staged)) return fail(400, "invalid", "Start with a fresh selection for this file.")
  const file = staged.row
  if (file.status === "uploading") await storage.upload(file, content)
  if (file.status === "uploading" && !await storage.ready(file)) return fail(409, "busy", "This upload expired. Select the file again.")
  return { status: 200, body: { ok: true, attachment: taskFileRef(file) } }
}

function matchesFile(name: string, bytes: Uint8Array): boolean {
  const ext = name.toLowerCase().split(".").at(-1)
  const prefix = (header: number[], offset = 0) => header.every((value, index) => bytes[index + offset] === value)
  if (ext === "pdf") return prefix([0x25, 0x50, 0x44, 0x46, 0x2d])
  if (ext === "png") return prefix([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  if (ext === "jpg" || ext === "jpeg") return prefix([0xff, 0xd8, 0xff])
  if (ext === "webp") return prefix([0x52, 0x49, 0x46, 0x46]) && prefix([0x57, 0x45, 0x42, 0x50], 8)
  if (ext === "docx" || ext === "xlsx") return prefix([0x50, 0x4b, 0x03, 0x04])
  try { return !new TextDecoder("utf-8", { fatal: true }).decode(bytes).includes("\0") } catch { return false }
}
