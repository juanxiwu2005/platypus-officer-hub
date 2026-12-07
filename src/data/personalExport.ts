import { visibleCheers } from "./cheers"
import type { DemoState, LogEntry } from "./types"
import { taskAttachmentDataUrl, taskWorkArchive, type SharedAttachmentResolver } from "../taskDetails/archive"
import { taskAttachmentBlob, type SavedTaskDraft } from "../taskDetails/fileStorage"
import { projectNode } from "../taskDetails/memberWork"
import { readSharedTaskAttachment } from "../taskDetails/attachments"
import { validAttachment } from "../taskDetails/data"
import type { TaskAttachment, TaskWork } from "../taskDetails/contracts"
import { PersonalTaskExportChanged, type PersonalTaskExportClient, type PersonalTaskExportFile } from "../taskDetails/personalExportContracts"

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

async function archivedOwnWork(client: PersonalTaskExportClient, personId: string, downloadShared?: SharedAttachmentResolver) {
  type Entry = { nodeId: string; title: string; work: TaskWork; files: Map<string, PersonalTaskExportFile> }
  const tasks = new Map<string, Entry>()
  const visited = new Set<string>()
  let after: string | undefined
  let complete = true
  do {
    const page = await client.page(after)
    for (const entry of page.entries) {
      if (entry.record.authorId !== personId) throw new PersonalTaskExportChanged()
      const task: Entry = tasks.get(entry.nodeId) ?? {
        nodeId: entry.nodeId, title: entry.title, files: new Map(),
        work: { version: entry.workVersion, revision: entry.workRevision, drafts: [], submissions: [], files: [] },
      }
      if (entry.kind === "draft") task.work.drafts.push(entry.record)
      else task.work.submissions.push(entry.record)
      for (const file of entry.files) if (entry.record.attachmentIds.includes(file.id)) task.files.set(file.id, file)
      if (entry.record.attachmentIds.some(id => !task.files.has(id))) complete = false
      tasks.set(entry.nodeId, task)
    }
    after = page.next ?? undefined
    if (after && visited.has(after)) throw new Error("Personal export history could not advance.")
    if (after) visited.add(after)
  } while (after)

  const taskWork = []
  const shared = client.cloud?.bind(client) ?? downloadShared
  for (const { nodeId, title, work, files } of tasks.values()) {
    for (const { inline, ...file } of files.values()) {
      let portable: TaskAttachment = file
      try {
        if (inline) {
          const loaded = await client.file(nodeId, file.id)
          if (!loaded.dataUrl || !validAttachment(loaded) || loaded.id !== file.id || loaded.size !== file.size || loaded.name !== file.name) throw new Error("This saved file is unavailable.")
          portable = { id: file.id, name: file.name, size: file.size, dataUrl: loaded.dataUrl }
        } else {
          const blob = file.storage === "club" ? await readSharedTaskAttachment(file, shared && (() => shared(nodeId, file.id)))
            : await taskAttachmentBlob(file)
          portable = { id: file.id, name: file.name, size: file.size, dataUrl: await taskAttachmentDataUrl(blob) }
        }
      } catch (error) {
        if (error instanceof PersonalTaskExportChanged) throw error
        complete = false
      }
      work.files.push(portable)
    }
    taskWork.push({ nodeId, title, work })
  }
  return { taskWork, complete }
}

export async function preparePersonalExport(state: DemoState, personId: string, log: LogEntry[], at: number, downloadShared?: SharedAttachmentResolver, client?: PersonalTaskExportClient) {
  if (state.viewerId !== personId || !state.people.some(person => person.id === personId)) throw new Error("Open your own account to export your data.")
  const { deletedEvent: _deletedEvent, ...active } = state
  void _deletedEvent
  const scoped = client ? await archivedOwnWork(client, personId, downloadShared) : undefined
  let archive: Awaited<ReturnType<typeof taskWorkArchive>> | null = null
  try {
    archive = await taskWorkArchive({ ...active, nodes: scoped ? [] : authoredNodes(state, personId) }, personId, { downloadShared, keepAvailable: true })
  } catch { /* Keep the member's metadata and text available if browser storage cannot be read. */ }
  if (client) await client.verify()
  const complete = !!archive?.complete && (!scoped || scoped.complete)
  return {
    data: { ...buildPersonalExport(archive?.state ?? state, personId, log, at, archive?.taskDrafts),
      ...(scoped ? { taskWork: scoped.taskWork } : {}), taskArchiveComplete: complete },
    complete,
  }
}
