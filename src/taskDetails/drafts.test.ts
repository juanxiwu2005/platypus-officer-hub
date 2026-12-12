import { webcrypto } from "node:crypto"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { TaskDraftSession, type DraftScope } from "./drafts"
import { readTaskDraft, writeTaskDraft, taskAttachmentBlob, draftNamespace } from "./fileStorage"
import { taskWorkArchive, restoreTaskWorkArchive } from "./archive"
import { seedDemo } from "../data/seed"
import { preparePersonalExport } from "../data/personalExport"
import { PersonalTaskExportChanged, type PersonalTaskExportClient, type PersonalTaskExportEntry } from "./personalExportContracts"
import { deleteEvent, undoDeleteEvent } from "../data/eventLifecycle"
import type { TaskWork } from "./contracts"

vi.mock("./fileStorage", async original => ({ ...await original<typeof import("./fileStorage")>(), ...await import("../test/taskFileStorageMock") }))
beforeAll(() => { vi.stubGlobal("crypto", webcrypto); vi.stubGlobal("indexedDB", {}) })
afterAll(() => vi.unstubAllGlobals())
const scope = (): DraftScope => ({ workspaceKey: crypto.randomUUID(), nodeId: "room", actorId: "jordan", ownerId: "jordan", ownerVersion: 0, workRevision: 0, details: "", files: [], hasDraft: false })
async function ready(session: TaskDraftSession) { await vi.waitFor(() => expect(session.getSnapshot().loading).toBe(false)) }

describe("durable automatic task drafts", () => {
  it("flushes the latest edits and files while a view is absent, restores them, and isolates tasks, people and assignments", async () => {
    const context = scope(), session = new TaskDraftSession(context)
    await ready(session)
    session.setDetails("Student Union, room 204")
    session.addFiles([new File(["confirmation"], "booking.txt")])
    session.setDetails("Student Union, room 204; east entrance")
    await session.flush()
    expect(session.getSnapshot()).toMatchObject({ saving: false, hasDraft: true, error: null })
    const reopened = new TaskDraftSession(context); await ready(reopened)
    expect(reopened.getSnapshot().details).toContain("east entrance")
    expect(await taskAttachmentBlob(reopened.getSnapshot().files[0])).toBeInstanceOf(Blob)
    for (const changed of [{ nodeId: "sap" }, { actorId: "alex" }, { ownerVersion: 1 }, { workspaceKey: crypto.randomUUID() }]) {
      const separate = new TaskDraftSession({ ...context, ...changed }); await ready(separate)
      expect(separate.getSnapshot().files).toEqual([])
      expect(separate.getSnapshot().details).toBe("")
    }
  })
  it("does not call a draft saved until its transaction completes, preserves failed edits and permits retry", async () => {
    const session = new TaskDraftSession(scope()); await ready(session)
    const original = writeTaskDraft
    let finish!: () => void
    const delayed = new Promise<void>(resolve => { finish = resolve })
    const storage = await import("./fileStorage")
    const write = vi.spyOn(storage, "writeTaskDraft").mockImplementationOnce(async (...args) => { await delayed; return original(...args) })
    session.addFiles([new File(["proof"], "proof.txt")])
    await vi.waitFor(() => expect(write).toHaveBeenCalled())
    expect(session.getSnapshot().saving).toBe(true)
    session.setDetails("Typed while the file was saving")
    write.mockRejectedValueOnce(new Error("Storage full"))
    finish()
    await expect(session.flush()).rejects.toThrow("Storage full")
    expect(session.getSnapshot()).toMatchObject({ details: "Typed while the file was saving", error: "Storage full", saving: false })
    expect(session.getSnapshot().files).toHaveLength(1)
    await session.flush()
    expect(session.getSnapshot()).toMatchObject({ error: null, saving: false })
    write.mockRestore()
  })
  it("rejects a stale tab instead of overwriting its newer draft", async () => {
    const context = scope(), first = new TaskDraftSession(context), stale = new TaskDraftSession(context)
    await Promise.all([ready(first), ready(stale)])
    first.setDetails("Newer saved result"); await first.flush()
    stale.setDetails("Keep this other copy")
    await expect(stale.flush()).rejects.toThrow("Another tab")
    const key = `${await draftNamespace(context.workspaceKey)}:${JSON.stringify(["room", "jordan", "jordan", 0])}`
    expect((await readTaskDraft(key))?.details).toBe("Newer saved result")
    expect(stale.getSnapshot().details).toBe("Keep this other copy")
  })
  it("exports the full bytes of published work and private drafts and stages a portable restore", async () => {
    const state = seedDemo(undefined, "v2"), node = state.nodes[0]
    const context = { ...scope(), workspaceKey: state.demoLinkKey, nodeId: node.id }, session = new TaskDraftSession(context)
    await ready(session)
    session.setDetails("Private unsubmitted result"); session.addFiles([new File(["complete bytes"], "booking.txt")]); await session.flush()
    const files = session.getSnapshot().files
    node.taskWork = { version: 2, revision: 1, files, drafts: [], submissions: [{ id: "s1", authorId: "jordan", ownerVersion: 0, details: "Published result", savedOn: state.today, attachmentIds: files.map(f => f.id) }] }
    const archive = await taskWorkArchive(state)
    expect(archive.taskDrafts[0]).toMatchObject({ details: "Private unsubmitted result", hasDraft: true })
    expect(archive.state.nodes[0].taskWork?.files[0].dataUrl).toBe(`data:application/octet-stream;base64,${btoa("complete bytes")}`)
    const restored = await restoreTaskWorkArchive({ ...archive, state: { ...archive.state, demoLinkKey: crypto.randomUUID() } })
    expect(restored.nodes[0].taskWork?.files[0].blobKey).toBeTruthy()
    expect(restored.nodes[0].taskWork?.files[0].dataUrl).toBeUndefined()
    const draft = new TaskDraftSession({ ...context, workspaceKey: restored.demoLinkKey }); await ready(draft)
    expect(draft.getSnapshot().details).toBe("Private unsubmitted result")
  })
  it("exports the member's submitted shared files and retains available work if one download fails", async () => {
    const context = scope()
    const state = { ...seedDemo(undefined, "v2"), demoLinkKey: context.workspaceKey, viewerId: "sam" }
    const node = state.nodes[0]
    const own = new TaskDraftSession({ ...context, nodeId: node.id, actorId: "sam" })
    const other = new TaskDraftSession({ ...context, nodeId: node.id, actorId: "maya" })
    await Promise.all([ready(own), ready(other)])
    own.setDetails("Member's own device draft")
    own.addFiles([new File(["draft bytes"], "draft.txt")])
    other.setDetails("Other member's device draft")
    await Promise.all([own.flush(), other.flush()])

    const shared = { id: "aaaaaaaa-ffff-4333-8333-000000000001", name: "submitted.txt", size: 5, storage: "club" as const }
    const missing = { ...shared, id: "aaaaaaaa-ffff-4333-8333-000000000002", name: "sometimes-missing.txt" }
    const team = { ...shared, id: "aaaaaaaa-ffff-4333-8333-000000000003", name: "other-member.txt" }
    const inline = { id: "legacy", name: "legacy.txt", size: 3, dataUrl: `data:application/octet-stream;base64,${btoa("old")}` }
    node.taskWork = {
      version: 2, revision: 2, files: [shared, missing, inline, team], drafts: [],
      submissions: [
        { id: "mine", authorId: "sam", ownerVersion: 0, details: "Older authored submission", savedOn: state.today, attachmentIds: [shared.id, inline.id, missing.id] },
        { id: "theirs", authorId: "maya", ownerVersion: 1, details: "Current teammate submission", savedOn: state.today, attachmentIds: [team.id] },
      ],
    }
    const resolve = vi.fn(async (_nodeId: string, id: string) => new Blob([id === missing.id ? "bad" : "proof"]))
    const result = await preparePersonalExport(state, "sam", [], 10, resolve)
    expect(resolve.mock.calls).toEqual([[node.id, shared.id], [node.id, missing.id]])
    expect(result).toMatchObject({ complete: false, data: { taskArchiveComplete: false } })
    expect(result.data.taskWork[0].work?.files).toEqual([
      { id: shared.id, name: shared.name, size: shared.size, dataUrl: `data:application/octet-stream;base64,${btoa("proof")}` },
      missing, inline,
    ])
    expect(result.data.taskDrafts).toMatchObject([{ details: "Member's own device draft", files: [{ dataUrl: `data:application/octet-stream;base64,${btoa("draft bytes")}` }] }])
    expect(JSON.stringify(result)).not.toContain("Current teammate submission")
    expect(JSON.stringify(result)).not.toContain("Other member's device draft")

    resolve.mockResolvedValue(new Blob(["proof"]))
    const retried = await preparePersonalExport(state, "sam", [], 11, resolve)
    expect(retried).toMatchObject({ complete: true, data: { taskArchiveComplete: true } })
  })
  it("archives paged self-evidence with exact inline and club files, and aborts an export whose scope changed", async () => {
    const state = { ...seedDemo(undefined, "v2"), viewerId: "sam" }
    const nodeId = state.nodes[0].id
    const cloud = { id: "aaaaaaaa-ffff-4333-8333-000000000004", name: "club.txt", size: 5, storage: "club" as const }
    const inline = { id: "legacy-inline", name: "inline.txt", size: 3, inline: true as const }
    const missing = { ...inline, id: "missing-inline", name: "missing.txt" }
    const record = (cursor: string, files: PersonalTaskExportEntry["files"]): PersonalTaskExportEntry => ({
      kind: "submission", nodeId, title: "Fictional task", workRevision: 21, workVersion: 2, cursor, files,
      record: { id: cursor, authorId: "sam", details: "Earlier saved result", ownerVersion: 0, savedOn: state.today, attachmentIds: files.map(file => file.id) },
    })
    const file = vi.fn(async (_node: string, id: string) => {
      if (id === missing.id) throw new Error("The attachment is unavailable.")
      return { id: inline.id, name: inline.name, size: inline.size, dataUrl: `data:application/octet-stream;base64,${btoa("old")}` }
    })
    const page = vi.fn<PersonalTaskExportClient["page"]>(async after => ({ ok: true, entries: after ? [record("1.2", [cloud, missing])] : [record("1.1", [inline])], next: after ? null : "1.1" }))
    const verify = vi.fn(async () => {})
    const download = vi.fn(async () => new Blob(["proof"]))
    const client = { page, file, verify }
    const result = await preparePersonalExport(state, "sam", [], 10, download, client)
    expect(page.mock.calls).toEqual([[undefined], ["1.1"]])
    expect(file.mock.calls).toEqual([[nodeId, inline.id], [nodeId, missing.id]])
    expect(download).toHaveBeenCalledExactlyOnceWith(nodeId, cloud.id)
    expect(verify).toHaveBeenCalledOnce()
    expect(result.data.taskWork[0].work?.submissions.map(entry => entry.id)).toEqual(["1.1", "1.2"])
    expect(result.data.taskWork[0].work?.files).toEqual([
      { id: inline.id, name: inline.name, size: inline.size, dataUrl: `data:application/octet-stream;base64,${btoa("old")}` },
      { id: cloud.id, name: cloud.name, size: cloud.size, dataUrl: `data:application/octet-stream;base64,${btoa("proof")}` },
      { id: missing.id, name: missing.name, size: missing.size },
    ])
    expect(result.complete).toBe(false)

    verify.mockRejectedValueOnce(new PersonalTaskExportChanged())
    await expect(preparePersonalExport(state, "sam", [], 11, download, client)).rejects.toBeInstanceOf(PersonalTaskExportChanged)
    const peer = record("1.3", [])
    const wrongSeat = { ...client, page: async () => ({ ok: true as const, entries: [{ ...peer, record: { ...peer.record, authorId: "maya" } } as PersonalTaskExportEntry], next: null }) }
    await expect(preparePersonalExport(state, "sam", [], 12, download, wrongSeat)).rejects.toBeInstanceOf(PersonalTaskExportChanged)
  })
  it("preserves the attachment bytes of a deleted event through export, restore and Undo", async () => {
    const state = seedDemo(undefined, "v2"), eventId = "e-night"
    const node = state.nodes.find(n => n.eventId === eventId)!
    const session = new TaskDraftSession({ ...scope(), workspaceKey: state.demoLinkKey, nodeId: node.id })
    await ready(session)
    session.addFiles([new File(["recoverable report"], "event-report.txt")]); await session.flush()
    const files = session.getSnapshot().files
    const taskWork: TaskWork = { version: 2, revision: 1, files, drafts: [], submissions: [{
      id: "s1", authorId: "jordan", ownerVersion: 0, details: "Published event report", savedOn: state.today, attachmentIds: files.map(f => f.id),
    }] }
    node.taskWork = taskWork
    state.nodes.push({ ...node, id: "linked-club-task", clubTask: true })
    const deleted = deleteEvent(state, eventId)
    const archived = await taskWorkArchive(deleted)
    const archivedFile = { id: files[0].id, name: "event-report.txt", size: 18, dataUrl: `data:application/octet-stream;base64,${btoa("recoverable report")}` }
    expect(archived.state.deletedEvent?.nodes.find(n => n.id === node.id)?.taskWork?.files).toEqual([archivedFile])
    expect(archived.state.deletedEvent?.linkedTasks[0]?.taskWork?.files).toEqual([archivedFile])
    const restored = await restoreTaskWorkArchive({ ...archived, state: { ...archived.state, demoLinkKey: crypto.randomUUID() } })
    const restoredFile = restored.deletedEvent?.nodes.find(n => n.id === node.id)?.taskWork?.files[0]
    expect(restoredFile?.blobKey).toBeTruthy()
    expect(restoredFile?.blobKey).not.toBe(files[0].blobKey)
    expect(restored.deletedEvent?.linkedTasks[0]?.taskWork?.files).toEqual([restoredFile])
    const back = undoDeleteEvent(restored, eventId)
    const reexported = await taskWorkArchive(back)
    expect(reexported.state.nodes.find(n => n.id === node.id)?.taskWork?.files).toEqual([archivedFile])

    // Old incomplete exports kept only the source browser's file reference in the Undo snapshot.
    await expect(restoreTaskWorkArchive({ state: deleted })).rejects.toThrow("missing an attachment's bytes")
    const missing = { ...deleted, deletedEvent: { ...deleted.deletedEvent!, nodes: deleted.deletedEvent!.nodes.map(n => n.id === node.id ? { ...n, taskWork: { ...taskWork, files: [{ ...files[0], blobKey: "missing-report" }] } } : n) } }
    await expect(taskWorkArchive(missing)).rejects.toThrow("Missing saved attachment")
  })
})
