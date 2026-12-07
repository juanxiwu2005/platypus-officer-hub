import type { Node } from "../data/types"
import { taskWork } from "./data"
import { targetLog } from "./targetDates"

function visibleTargets(node: Node, personId: string | null): Node["targetDates"] {
  if (node.targetDates === undefined) return undefined
  const log = targetLog(node)
  if (!log) return { version: 1, revision: -1, changes: [] }
  return {
    ...log,
    changes: log.changes.map(change => {
      if (personId !== null && (change.actorId === personId || change.ownerId === personId || change.notifiedPersonIds.includes(personId))) return change
      return { ...change, message: "", notifiedPersonIds: [] }
    }),
  }
}

/** A task's shared submission history is separate from each author's private draft and evidence. */
export function projectNode(node: Node, personId: string | null, submissions: "club" | "own", compact = false): Node {
  if (node.matching === undefined && node.targetDates === undefined && node.taskWork === undefined && node.priorSubmissionCount === undefined) return node
  const { matching: _matching, targetDates: _history, priorSubmissionCount: _count, ...shared } = node
  void _matching; void _history; void _count
  const targetDates = visibleTargets(node, personId)
  const visible = { ...shared, ...(targetDates ? { targetDates } : {}) }
  if (node.taskWork === undefined) return visible
  const work = taskWork(node)
  // Preserve the invalid-work read-only state without returning any unreadable contents.
  if (!work) return { ...visible, taskWork: { version: 1, revision: -1, drafts: [], submissions: [], files: [] } }
  const drafts = work.drafts.filter(draft => draft.authorId === personId)
  const sharedWork = submissions === "own" ? work.submissions.filter(record => record.authorId === personId) : work.submissions
  const latest = sharedWork.at(-1)
  // Keep every submission the member authored for their personal export, and the current shared submission for the editor.
  const saved = compact ? sharedWork.filter(record => record === latest || record.authorId === personId) : sharedWork
  const priorSubmissionCount = compact ? Math.max(0, sharedWork.length - 1) : 0
  const ids = new Set([...drafts, ...saved].flatMap(record => record.attachmentIds))
  return { ...visible, ...(priorSubmissionCount ? { priorSubmissionCount } : {}),
    taskWork: { ...work, drafts, submissions: saved, files: work.files.filter(file => ids.has(file.id)) } }
}
