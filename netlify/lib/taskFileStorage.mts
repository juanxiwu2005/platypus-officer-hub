import { taskFileDigest, type TaskFileRow, type TaskFilesDb } from "../../src/server/taskFiles.ts"
import { MAX_FILE_BYTES } from "../../src/taskDetails/data.ts"
import { boundedBody } from "./playbookImportStorage.mts"
import { eq, rest, serverHeaders, SupabaseError, type SupabaseConfig } from "./supabase.mts"

const BUCKET = "club-task-attachments"
type Key = Pick<TaskFileRow, "club_id" | "id">
const path = (file: Key) => `${file.club_id}/${file.id}`
const filter = (file: Key) => `club_id=${eq(file.club_id)}&id=${eq(file.id)}`
const object = (c: SupabaseConfig) => `${c.url}/storage/v1/object`
const headers = { "cache-control": "no-store" }
const post = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body) })

export function supabaseTaskFiles(c: SupabaseConfig): TaskFilesDb {
  async function download(file: TaskFileRow) {
    const res = await fetch(`${object(c)}/authenticated/${BUCKET}/${path(file)}`, {
      headers: serverHeaders(c), redirect: "error", signal: AbortSignal.timeout(10_000),
    })
    if (!res.ok) throw new SupabaseError("Shared task file could not be read")
    return await boundedBody(res, MAX_FILE_BYTES)
  }
  return {
    async reserve(file, clubVersion) {
      const result = await rest<"reserved" | "existing" | "busy" | "quota" | "invalid">(c, "rpc/reserve_task_attachment", post({
        p_club: file.club_id, p_from: clubVersion, p_id: file.id, p_node: file.node_id, p_actor: file.actor_user_id,
        p_person: file.person_id, p_owner: file.owner_id, p_owner_version: file.owner_version,
        p_name: file.name, p_size: file.size, p_sha: file.sha256,
      }))
      if (result !== "reserved" && result !== "existing") return { outcome: result }
      const [row] = await rest<TaskFileRow[]>(c, `task_attachments?${filter(file)}`)
      if (!row || row.status === "expired") return { outcome: "invalid" }
      return { outcome: result, row }
    },
    async upload(file, content) {
      const res = await fetch(`${object(c)}/${BUCKET}/${path(file)}`, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
        headers: serverHeaders(c, { "content-type": "application/octet-stream", "x-upsert": "false", ...headers }),
        body: Buffer.from(content),
      })
      if (res.ok) return
      if (res.status === 400 || res.status === 409) {
        // The immutable object may already exist after a lost acknowledgement.
        const stored = await download(file)
        if (stored.byteLength === file.size && taskFileDigest(stored) === file.sha256) return
      }
      throw new SupabaseError("Shared task file upload failed")
    },
    ready(file) {
      return rest(c, "rpc/ready_task_attachment", post({ p_club: file.club_id, p_id: file.id, p_sha: file.sha256 }))
    },
    load(clubId, ids) {
      return rest(c, `task_attachments?club_id=${eq(clubId)}&id=in.(${ids.join(",")})`)
    },
    download,
  }
}

/** Release only staging objects leased by the database. An interrupted run can be retried. */
export async function cleanExpiredTaskFiles(c: SupabaseConfig): Promise<number> {
  const files = await rest<Key[]>(c, "rpc/claim_expired_task_attachments", post({}))
  if (!files.length) return 0
  const res = await fetch(`${object(c)}/${BUCKET}`, {
    method: "DELETE", redirect: "error", signal: AbortSignal.timeout(10_000), headers: serverHeaders(c),
    body: JSON.stringify({ prefixes: files.map(path) }),
  })
  if (!res.ok) throw new SupabaseError("Could not clean up expired task files")
  await Promise.all(files.map(file => rest(c, `task_attachments?${filter(file)}&status=eq.expired`, { method: "DELETE" })))
  return files.length
}
