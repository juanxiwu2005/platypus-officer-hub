import type { DemoState, Node, Person } from "../data/types"
import type { TaskAttachment, TaskWorkRecord } from "../taskDetails/contracts"
import { validAttachment } from "../taskDetails/data"
import { taskSubmissionEvidence } from "../taskDetails/memberWork"
import { PERSONAL_TASK_EXPORT_PAGE_SIZE, type PersonalTaskExportEntry, type PersonalTaskExportFile } from "../taskDetails/personalExportContracts"
import type { ClubRow, MemberRow } from "./handler"
import { historyAuthority, type HistoryAuthority } from "./taskSubmissionHistory"

export type TaskExportRead = {
  revision: number
  scope: string
  after?: [node: number, record: number]
  file?: { nodeId: string; fileId: string }
  verify?: true
}

export interface TaskExportSource {
  ownerId: string
  revision: number
  readable?: boolean
  is_test?: boolean
  authority: HistoryAuthority
  entries: PersonalTaskExportEntry[]
  file: TaskAttachment | null
}

export function parseTaskExportRead(query?: URLSearchParams): TaskExportRead | null {
  const scope = query?.get("scope"), revision = query?.get("revision"), after = query?.get("after")
  const nodeId = query?.get("node"), fileId = query?.get("file"), verify = query?.get("verify")
  if (!scope || !/^[a-f0-9]{64}$/.test(scope) || !revision || !/^\d+$/.test(revision) || !Number.isSafeInteger(Number(revision)) || query?.has("actAs")) return null
  if (after !== null && after !== undefined && !/^[1-9]\d{0,8}\.(?:0|[1-9]\d{0,8})$/.test(after)) return null
  if (nodeId != null || fileId != null) {
    if (!nodeId || nodeId.length > 200 || nodeId.includes("\0") || !fileId || !/^[\w-]{1,100}$/.test(fileId) || after || verify != null) return null
    return { revision: Number(revision), scope, file: { nodeId, fileId } }
  }
  if (verify != null && (verify !== "1" || after)) return null
  const [node, record] = (after ?? "").split(".").map(Number)
  return { revision: Number(revision), scope, ...(after ? { after: [node, record] } : {}), ...(verify ? { verify: true as const } : {}) }
}

function ownTaskWork(node: Node, person: Person) {
  const evidence = taskSubmissionEvidence(node, person, person.id)
  if (!evidence) return null
  return {
    ...evidence,
    drafts: person.leftOn ? [] : evidence.work.drafts.filter(record => record.authorId === person.id),
    submissions: evidence.submissions.filter(record => record.authorId === person.id),
  }
}

const metadata = ({ id, name, size, storage, blobKey, dataUrl }: TaskAttachment): PersonalTaskExportFile =>
  ({ id, name, size, ...(storage ? { storage } : {}), ...(blobKey ? { blobKey } : {}), ...(dataUrl ? { inline: true } : {}) })

const recordBody = ({ authorId, details, attachmentIds, savedOn }: TaskWorkRecord) => ({ authorId, details, attachmentIds, savedOn })

/** Older deployments keep the same bounded wire format and permissions when the targeted read RPC is absent. */
export function fallbackTaskExportSource(row: ClubRow, member: MemberRow, read: TaskExportRead): TaskExportSource | null {
  const state: DemoState = row.state
  const person = state.people.find(entry => entry.id === member.person_id)
  if (!person) return null
  const source: TaskExportSource = { ownerId: person.id, revision: row.version, is_test: row.is_test, authority: historyAuthority(state), entries: [], file: null }
  if (read.verify || read.revision !== row.version) return source
  if (read.file) {
    const { nodeId, fileId } = read.file
    const task = state.nodes.find(node => node.id === nodeId)
    const work = task && ownTaskWork(task, person)
    const file = work && [...work.drafts, ...work.submissions].some(record => record.attachmentIds.includes(fileId))
      && work.work.files.find(file => file.id === fileId)
    if (file && file.dataUrl && validAttachment(file)) source.file = { id: file.id, name: file.name, size: file.size, dataUrl: file.dataUrl }
    return source
  }
  const [afterNode, afterRecord] = read.after ?? [0, 0]
  for (const [index, node] of state.nodes.entries()) {
    const nodePosition = index + 1
    if (nodePosition < afterNode) continue
    const work = ownTaskWork(node, person)
    if (!work) continue
    const files = new Map(work.work.files.map(file => [file.id, file]))
    const fields = (record: TaskWorkRecord, position: number) => ({
      nodeId: node.id, title: person.leftOn ? "Past task" : node.title, workVersion: work.work.version, workRevision: work.revision,
      cursor: `${nodePosition}.${position}`,
      files: record.attachmentIds.flatMap(id => { const file = files.get(id); return file ? [metadata(file)] : [] }),
    })
    const ownDraft = work.drafts[0]
    if (ownDraft && nodePosition > afterNode) source.entries.push({ ...fields(ownDraft, 0), kind: "draft", record: recordBody(ownDraft) })
    if (source.entries.length > PERSONAL_TASK_EXPORT_PAGE_SIZE) return source
    const submissionIds = new Set(work.submissions.map(record => record.id))
    for (const [i, record] of work.work.submissions.entries()) {
      if (!submissionIds.has(record.id) || (nodePosition === afterNode && i + 1 <= afterRecord)) continue
      source.entries.push({ ...fields(record, i + 1), kind: "submission", record: { ...recordBody(record), id: record.id, ownerVersion: record.ownerVersion } })
      if (source.entries.length > PERSONAL_TASK_EXPORT_PAGE_SIZE) return source
    }
    if (source.entries.length > PERSONAL_TASK_EXPORT_PAGE_SIZE) return source
  }
  return source
}
