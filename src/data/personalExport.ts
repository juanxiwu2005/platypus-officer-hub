import { visibleCheers } from "./cheers"
import type { DemoState, LogEntry } from "./types"
import { taskWorkArchive, type SharedAttachmentResolver } from "../taskDetails/archive"
import type { SavedTaskDraft } from "../taskDetails/fileStorage"
import { projectNode } from "../taskDetails/memberWork"

function authoredNodes(state: DemoState, personId: string) {
  return state.nodes.flatMap(node => {
    if (!Array.isArray(node.taskWork?.drafts) || !Array.isArray(node.taskWork?.submissions)
      || ![...node.taskWork.drafts, ...node.taskWork.submissions].some(record => record?.authorId === personId)) return []
    return [projectNode(node, personId, "own")]
  })
}

export function buildPersonalExport(state: DemoState, personId: string, log: LogEntry[], at: number, drafts: SavedTaskDraft[] = []) {
  const person = state.people.find(entry => entry.id === personId)
  if (!person || state.viewerId !== personId) throw new Error("Open your own account to export your data.")
  const { calendarLink: _calendarLink, ...profile } = person
  void _calendarLink
  return {
    format: "platypus-personal-export",
    formatVersion: 1,
    exportedAt: new Date(at).toISOString(),
    organization: { name: state.org.name, school: state.org.school },
    profile,
    notifications: state.notifications.filter(notice => notice.recipientId === personId),
    cheers: visibleCheers(state, personId).map(cheer => ({ ...cheer, seenBy: cheer.seenBy.filter(id => id === personId) })),
    learning: state.learning?.[personId] ?? null,
    taskWork: authoredNodes(state, personId).map(node => ({ nodeId: node.id, title: node.title, work: node.taskWork })),
    taskDrafts: drafts.filter(draft => draft.authorId === personId).map(({ nodeId, details, files, updatedAt }) => ({ nodeId, details, files, updatedAt })),
    interactionLog: log.filter(entry => entry.actor === personId).map(({ seq, at, type, applied }) => ({ seq, at, type, applied })),
  }
}

export async function preparePersonalExport(state: DemoState, personId: string, log: LogEntry[], at: number, downloadShared?: SharedAttachmentResolver) {
  if (state.viewerId !== personId || !state.people.some(person => person.id === personId)) throw new Error("Open your own account to export your data.")
  const { deletedEvent: _deletedEvent, ...active } = state
  void _deletedEvent
  let archive: Awaited<ReturnType<typeof taskWorkArchive>> | null = null
  try {
    archive = await taskWorkArchive({ ...active, nodes: authoredNodes(state, personId) }, personId, { downloadShared, keepAvailable: true })
  } catch { /* Keep the member's metadata and text available if saved work cannot be read. */ }
  const complete = archive?.complete ?? false
  return {
    data: { ...buildPersonalExport(archive?.state ?? state, personId, log, at, archive?.taskDrafts), taskArchiveComplete: complete },
    complete,
  }
}
