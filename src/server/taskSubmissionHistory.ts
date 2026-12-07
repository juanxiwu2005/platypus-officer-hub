import { createHash } from "node:crypto"
import type { SeatView } from "../data/capabilities"
import type { DemoState, Node, PermissionMap } from "../data/types"
import { stableJson } from "../lib/sameJson"
import { taskWork, validAttachment } from "../taskDetails/data"
import type { SubmissionHistoryItem, TaskAttachment } from "../taskDetails/contracts"
import type { ClubRow, MemberRow } from "./handler"

export const HISTORY_PAGE_SIZE = 8

export type HistoryAuthority = SeatView & { permissions?: PermissionMap | null }

export type HistoryRead = {
  nodeId: string
  revision: number
  scope: string
  actor?: string
  after?: string
  file?: { submissionId: string; fileId: string }
}

export interface HistorySource {
  ownerId: string
  is_test?: boolean
  authority: HistoryAuthority
  revision: number | null
  anchorFound: boolean
  entries: SubmissionHistoryItem[]
  file: TaskAttachment | null
}

export function parseHistoryRead(query?: URLSearchParams): HistoryRead | null {
  const nodeId = query?.get("node"), scope = query?.get("scope"), revisionRaw = query?.get("revision")
  const actor = query?.get("actAs"), after = query?.get("after"), submissionId = query?.get("submission"), fileId = query?.get("file")
  const revision = Number(revisionRaw)
  const key = (value: string | null | undefined, max = 200) => Boolean(value && value.length <= max && !value.includes("\0"))
  if (!nodeId || !key(nodeId) || !scope || !/^[0-9a-f]{64}$/.test(scope) || !revisionRaw || !/^\d+$/.test(revisionRaw) || !Number.isSafeInteger(revision)) return null
  if (actor != null && !key(actor, 100) || after != null && !key(after)) return null
  if ((submissionId != null || fileId != null) && (!key(submissionId) || !fileId || !/^[\w-]{1,100}$/.test(fileId) || after != null)) return null
  return { nodeId, revision, scope, ...(actor ? { actor } : {}), ...(after ? { after } : {}), ...(submissionId && fileId ? { file: { submissionId, fileId } } : {}) }
}

export function historyAuthority(state: DemoState): HistoryAuthority {
  return { people: state.people, roles: state.roles, permissions: state.org.settings.permissions ?? null }
}

/** This authorizes reuse of an on-demand view independently of the club's ordinary version. */
export function memberReadScope(clubId: string, accountId: string, authority: HistoryAuthority, ownerId: string, actorId: string, testViewAs: boolean): string {
  const seat = (id: string) => {
    const p = authority.people.find(person => person.id === id)
    const role = p && authority.roles.find(entry => entry.id === p.roleId)
    return p ? [p.id, p.roleId, p.leftOn ?? null, p.incomingFor ?? null, role?.holderId ?? null, role?.fn ?? null] : null
  }
  return createHash("sha256").update(stableJson(["member-read-v1", clubId, accountId, seat(ownerId), seat(actorId), testViewAs, authority.permissions ?? null])).digest("hex")
}

function projectedWork(node: Node | undefined, personId: string, isFormer: boolean, ownerId: string) {
  const work = node && taskWork(node)
  if (!work) return null
  const allowed = isFormer
    ? (ownerId === personId ? work.submissions.filter(record => record.authorId === personId) : [])
    : work.submissions
  if (isFormer && node?.ownerId !== personId && !allowed.length) return null
  return { work, allowed }
}

/** Compatibility for a database before the read RPC. The same scoped, bounded wire shape is returned. */
export function fallbackHistorySource(row: ClubRow, member: MemberRow, read: HistoryRead): HistorySource {
  const { state } = row
  const actorId = read.actor ?? member.person_id
  const person = state.people.find(entry => entry.id === actorId)
  const ownWork = person && projectedWork(state.nodes.find(n => n.id === read.nodeId), actorId, !!person.leftOn, member.person_id)
  const base: HistorySource = {
    ownerId: member.person_id, is_test: row.is_test, authority: historyAuthority(state), revision: ownWork?.work.revision ?? null,
    anchorFound: !read.after, entries: [], file: null,
  }
  if (!ownWork || ownWork.work.revision !== read.revision) return base
  const { allowed, work } = ownWork
  if (read.file) {
    const wanted = read.file
    const index = allowed.findIndex(entry => entry.id === wanted.submissionId)
    const submission = index >= 0 && index < allowed.length - 1 ? allowed[index] : undefined
    const file = submission?.attachmentIds.includes(wanted.fileId) && work.files.find(entry => entry.id === wanted.fileId)
    return { ...base, file: file && validAttachment(file) ? file : null }
  }
  const end = read.after ? allowed.findIndex(entry => entry.id === read.after) : allowed.length - 1
  if (end < 0) return base
  const files = new Map(work.files.map(file => [file.id, file]))
  const entries = allowed.slice(Math.max(0, end - HISTORY_PAGE_SIZE - 1), end).reverse().map(entry => ({
    ...entry,
    files: entry.attachmentIds.flatMap(id => {
      const file = files.get(id)
      if (!file) return []
      const { dataUrl: _bytes, ...metadata } = file
      void _bytes
      return [metadata]
    }),
  }))
  return { ...base, anchorFound: true, entries }
}
