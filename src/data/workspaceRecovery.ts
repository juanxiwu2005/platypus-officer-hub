import { taskWorkArchive } from "../taskDetails/archive"

export type WorkspaceArchive = Awaited<ReturnType<typeof taskWorkArchive>>
export interface WorkspaceCopy { id: string; name: string; savedAt: number; inviteCode: string }

const DATABASE = "platypus.workspace-recovery"
const COPIES = "copies"
const ARCHIVES = "archives"

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore(COPIES, { keyPath: "id" })
      request.result.createObjectStore(ARCHIVES)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error("Workspace recovery storage is blocked."))
  })
}

function read<T>(storeName: string, query: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then(db => new Promise<T>((resolve, reject) => {
    const tx = db.transaction(storeName, "readonly")
    const request = query(tx.objectStore(storeName))
    tx.oncomplete = () => { db.close(); resolve(request.result) }
    tx.onabort = () => { db.close(); reject(tx.error) }
  }))
}

export const workspaceCopies = () => read<WorkspaceCopy[]>(COPIES, store => store.getAll())

export const workspaceArchive = (id: string) => read<WorkspaceArchive | undefined>(ARCHIVES, store => store.get(id))

/** Store the complete snapshot and its menu entry together, without replacing earlier backups. */
export async function backUpWorkspace(archive: WorkspaceArchive): Promise<void> {
  const savedAt = Date.now()
  const copy = { id: crypto.randomUUID(), name: archive.state.org.name, savedAt, inviteCode: archive.state.org.inviteCode }
  const db = await open()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([COPIES, ARCHIVES], "readwrite")
    tx.oncomplete = () => { db.close(); resolve() }
    tx.onabort = () => { db.close(); reject(tx.error) }
    tx.objectStore(COPIES).add(copy)
    tx.objectStore(ARCHIVES).add(archive, copy.id)
  })
}

/** Private drafts can be the only user-authored work in an otherwise pristine sample club. */
export { taskWorkArchive as archiveWorkspace }
