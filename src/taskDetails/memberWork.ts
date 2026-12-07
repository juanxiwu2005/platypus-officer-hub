import type { Node, Person } from "../data/types"
import type { TaskWork, TaskWorkRecord, TaskSubmission } from "./contracts"
import { taskWork } from "./data"
import { targetLog } from "./targetDates"

function visibleTargets(node: Node, personId: string | null): Node["targetDates"] {
  if (node.targetDates === undefined) return undefined
  const log = targetLog(node)
  if (!log) return { version: 1, revision: -1, changes: [] }
  return {
    version: log.version, revision: log.revision,
    changes: log.changes.map(change => {
      const participant = personId !== null && (change.actorId === personId || change.ownerId === personId || change.notifiedPersonIds.includes(personId))
      return {
        id: change.id, actorId: change.actorId, ownerId: change.ownerId, ownerVersion: change.ownerVersion,
        on: change.on, previousDate: change.previousDate, date: change.date, affectedNodeIds: change.affectedNodeIds,
        message: participant ? change.message : "", notifiedPersonIds: participant ? change.notifiedPersonIds : [],
      }
    }),
  }
}

function workRecord(record: TaskWorkRecord): TaskWorkRecord {
  return { authorId: record.authorId, details: record.details, attachmentIds: record.attachmentIds, savedOn: record.savedOn }
}

function pickWork(work: TaskWork, drafts: TaskWorkRecord[], submissions: TaskSubmission[], revision = work.revision): TaskWork {
  const ids = new Set([...drafts, ...submissions].flatMap(record => record.attachmentIds))
  const files = work.files.filter(file => ids.has(file.id)).map(file => ({
    id: file.id, name: file.name, size: file.size, ...(file.storage === "club" ? { storage: "club" as const } : file.dataUrl !== undefined ? { dataUrl: file.dataUrl } : { blobKey: file.blobKey }),
  }))
  return {
    version: work.version, revision, files, drafts: drafts.map(workRecord),
    submissions: submissions.map(record => ({ ...workRecord(record), id: record.id, ownerVersion: record.ownerVersion })),
  }
}

/** Evidence shared by the browser projection, history endpoint, and private file downloads. */
export function taskSubmissionEvidence(node: Node | undefined, actor: Pick<Person, "id" | "leftOn" | "incomingFor">, boundPersonId: string | null) {
  if (node?.taskWork === undefined || (!actor.leftOn && actor.incomingFor && node.status === "done")) return null
  const work = taskWork(node)
  if (!work) return null
  if (!actor.leftOn && !actor.incomingFor) return { work, submissions: work.submissions, revision: work.revision }
  const privateId = actor.id === boundPersonId ? boundPersonId : null
  const submissions = ownSubmissions(work, privateId, actor.leftOn)
  if (actor.leftOn && !submissions.length) return null
  return { work, submissions, revision: actor.leftOn ? submissions.length : work.revision }
}

const ownSubmissions = (work: TaskWork, personId: string | null, leftOn?: string | null) =>
  work.submissions.filter(record => record.authorId === personId && (!leftOn || record.savedOn <= leftOn))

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
  const sharedWork = submissions === "own" ? ownSubmissions(work, personId) : work.submissions
  const latest = sharedWork.at(-1)
  // Keep every submission the member authored for their personal export, and the current shared submission for the editor.
  const saved = compact ? sharedWork.filter(record => record === latest || record.authorId === personId) : sharedWork
  const priorSubmissionCount = compact ? Math.max(0, sharedWork.length - 1) : 0
  return { ...visible, ...(priorSubmissionCount ? { priorSubmissionCount } : {}), taskWork: pickWork(work, drafts, saved) }
}

/** The former member owns their evidence. A current task row is never a historical copy of its original title, assignments or links. */
export function formerTask(node: Node, personId: string, leftOn: string, completedOn: string | undefined, includePrivate: boolean, compact = false): Node | null {
  const evidence = includePrivate && leftOn ? taskSubmissionEvidence(node, { id: personId, leftOn }, personId) : null
  if (!completedOn && !evidence) return null
  const priorSubmissionCount = compact && evidence ? evidence.submissions.length - 1 : 0
  return {
    id: node.id, title: "Past task", eventId: null, stepKey: null, phase: null, fn: "programs",
    ownerId: completedOn ? personId : null, approverRoleId: null, consultedRoleIds: [], informedRoleIds: [],
    dependsOn: [], tier: "light", estDays: 0, anchor: null, clubDeadlineOverride: null, officialDeadline: null,
    clubDeadline: null, latestStart: null, ruleIds: [], status: "done", acceptedOn: null, waitingOn: null,
    draftLink: null, why: "", source: "", lastUpdate: completedOn ?? evidence?.submissions.at(-1)?.savedOn ?? null,
    ...(completedOn ? { completedOn } : {}),
    ...(priorSubmissionCount ? { priorSubmissionCount } : {}),
    ...(evidence ? { taskWork: pickWork(evidence.work, [], evidence.submissions, evidence.revision) } : {}),
  }
}

/** Incoming officers can read open tasks. Private working links and other authors' work remain with current officers. */
export function incomingTask(node: Node, personId: string | null, openIds: ReadonlySet<string>, compact = false): Node {
  const { externalLinks: _links, targetDates: _targets, workflowSource: _template, ...open } = projectNode(node, personId, "own", compact)
  void _links; void _targets; void _template
  return { ...open, draftLink: null, dependsOn: open.dependsOn.filter(id => openIds.has(id)) }
}
