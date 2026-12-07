import type { DemoState, Node } from "../data/types"
import type { TaskAttachment } from "./contracts"
import { readSharedTaskAttachment } from "./attachments"
import { taskWork, validAttachment } from "./data"
import { draftNamespace, listTaskDrafts, taskAttachmentBlob, writeTaskDraft, readTaskDraft, type SavedTaskDraft } from "./fileStorage"
import { draftKeySuffix, flushWorkspaceDrafts } from "./drafts"

export function taskAttachmentDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(`data:application/octet-stream;base64,${String(reader.result).split(",")[1]}`); reader.onerror = () => reject(new Error("An attachment could not be exported.")); reader.readAsDataURL(blob) })
}

async function mapTaskFiles(state: DemoState, mapFile: (file: TaskAttachment, nodeId: string) => Promise<TaskAttachment>, restoring = false): Promise<DemoState> {
  async function mapNodes(nodes: Node[]) {
    const mapped: Node[] = []
    for (const node of nodes) {
      if (node.taskWork === undefined) { mapped.push(node); continue }
      const work = taskWork(node)
      if (!work) throw new Error("A task has unreadable saved work.")
      const files = []
      for (const file of work.files) files.push(await mapFile(file, node.id))
      mapped.push({ ...node, taskWork: { ...work, version: restoring ? 2 : work.version, files } })
    }
    return mapped
  }

  const nodes = await mapNodes(state.nodes)
  const deleted = state.deletedEvent
  if (!deleted) return { ...state, nodes }
  return { ...state, nodes, deletedEvent: { ...deleted, nodes: await mapNodes(deleted.nodes), linkedTasks: await mapNodes(deleted.linkedTasks) } }
}

export type SharedAttachmentResolver = (nodeId: string, attachmentId: string) => Promise<Blob>

/** A complete export embeds actual bytes, including automatically saved private drafts. */
export async function taskWorkArchive(state: DemoState, draftAuthorId?: string, options: { downloadShared?: SharedAttachmentResolver; keepAvailable?: boolean } = {}) {
  let complete = true
  function unavailable(error: unknown) {
    if (!options.keepAvailable) throw error
    complete = false
  }

  try { await flushWorkspaceDrafts(state.demoLinkKey, draftAuthorId) } catch (error) { unavailable(error) }
  const cache = new Map<TaskAttachment, TaskAttachment>()
  const { downloadShared } = options
  async function portable(file: TaskAttachment, nodeId: string): Promise<TaskAttachment> {
    const cached = file.storage === "club" ? undefined : cache.get(file)
    if (cached) return cached
    try {
      const read = () => file.storage === "club" ? readSharedTaskAttachment(file, downloadShared && (() => downloadShared(nodeId, file.id))) : taskAttachmentBlob(file)
      const value = { id: file.id, name: file.name, size: file.size, dataUrl: file.dataUrl ?? await taskAttachmentDataUrl(await read()) }
      if (file.storage !== "club") cache.set(file, value)
      return value
    } catch (error) {
      unavailable(error)
      return file
    }
  }
  const archived = await mapTaskFiles(state, portable)
  let drafts: SavedTaskDraft[] = []
  try {
    if (typeof indexedDB !== "undefined") drafts = await listTaskDrafts(await draftNamespace(state.demoLinkKey))
    else if (options.keepAvailable) complete = false
  } catch (error) { unavailable(error) }
  const taskDrafts = []
  for (const draft of drafts) {
    if (!draft.hasDraft || (draftAuthorId !== undefined && draft.authorId !== draftAuthorId)) continue
    const files = []
    for (const file of draft.files) files.push(await portable(file, draft.nodeId))
    taskDrafts.push({ ...draft, files })
  }
  return { state: archived, taskDrafts, complete }
}

/** Importers first stage file bytes in IndexedDB, then commit the returned small business snapshot. */
export async function restoreTaskWorkArchive(archive: { state: DemoState; taskDrafts?: SavedTaskDraft[] }): Promise<DemoState> {
  const namespace = await draftNamespace(archive.state.demoLinkKey)
  const cache = new Map<string, TaskAttachment>()
  async function restoreFile(file: TaskAttachment): Promise<TaskAttachment> {
    if (!validAttachment(file) || !file.dataUrl) throw new Error("The export is missing an attachment's bytes.")
    if (cache.has(file.id)) return cache.get(file.id)!
    const blobKey = crypto.randomUUID(), ref = { id: file.id, name: file.name, size: file.size, blobKey }
    const key = `${namespace}:restored-file:${blobKey}`
    await writeTaskDraft({ key, version: 1, revision: 0, nodeId: "", authorId: "", ownerId: null, ownerVersion: 0, baseWorkRevision: 0, details: "", files: [], hasDraft: false, updatedAt: Date.now() }, 0, [{ ref, blob: await taskAttachmentBlob(file) }])
    cache.set(file.id, ref); return ref
  }
  const restored = await mapTaskFiles(archive.state, restoreFile, true)
  for (const draft of archive.taskDrafts ?? []) {
    const key = `${namespace}:${draftKeySuffix({ nodeId: draft.nodeId, actorId: draft.authorId, ownerId: draft.ownerId, ownerVersion: draft.ownerVersion })}`
    const old = await readTaskDraft(key)
    if (old) await writeTaskDraft({ ...old, key: `${key}:backup:${crypto.randomUUID()}`, revision: 0 }, 0)
    await writeTaskDraft({ ...draft, key, files: await Promise.all(draft.files.map(restoreFile)) }, old?.revision ?? 0)
  }
  return restored
}
