import { createHash } from "node:crypto"
import { IMPORT_FILE_BYTES } from "../../src/server/playbookImport/contract.ts"
import type { ImportDb, Original, StoredImport } from "../../src/server/playbookImport/handler.ts"
import { eq, rest, serverHeaders, supabaseClubDb, SupabaseError, type SupabaseConfig } from "./supabase.mts"

const bucket = "playbook-import-originals"
const objectKey = (item: StoredImport) => `${bucket}/${item.club_id}/${item.id}/original`
const itemFilter = (clubId: string, id: string) => `club_id=${eq(clubId)}&id=${eq(id)}`
const metadata = { "cache-control": "no-store" }

export const digest = (data: Uint8Array) => createHash("sha256").update(data).digest("hex")

export async function boundedBody(res: Pick<Response, "headers" | "body">, maximum: number): Promise<Uint8Array> {
  const size = Number(res.headers.get("content-length"))
  if (size > maximum) { await res.body?.cancel(); throw new RangeError("Response exceeded the permitted size") }
  const reader = res.body?.getReader(), parts: Uint8Array[] = []
  let length = 0
  if (!reader) return new Uint8Array()
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > maximum) { await reader.cancel(); throw new RangeError("Response exceeded the permitted size") }
      parts.push(value)
    }
    const result = new Uint8Array(length)
    let offset = 0
    for (const chunk of parts) { result.set(chunk, offset); offset += chunk.byteLength }
    return result
  } finally { reader.releaseLock() }
}

export function supabasePlaybookImportDb(c: SupabaseConfig): ImportDb {
  const object = `${c.url}/storage/v1/object`
  return {
    club: supabaseClubDb(c),
    async load(clubId, id) {
      const rows = await rest<StoredImport[]>(c, `playbook_imports?${itemFilter(clubId, id)}`)
      return rows[0] ?? null
    },
    list(clubId, ownerId) {
      const owner = ownerId ? `&actor_id=${eq(ownerId)}` : ""
      return rest(c, `playbook_imports?select=id,name,status,created_at,updated_at,attempts,archive_ready,error,actor_id,published_count&club_id=${eq(clubId)}${owner}&order=created_at.desc&limit=100`)
    },
    reserve(input, actor, clubVersion) {
      return rest(c, "rpc/reserve_playbook_import", { method: "POST", body: JSON.stringify({
        p_club: input.club_id, p_id: input.id, p_person: input.person_id, p_name: input.name,
        p_mime: input.mime, p_sha: input.sha256, p_actor: actor, p_from: clubVersion,
      }) })
    },
    async update(item, patch) {
      const rows = await rest<StoredImport[]>(c, `playbook_imports?${itemFilter(item.club_id, item.id)}&input_revision=eq.${item.input_revision}`, {
        method: "PATCH", headers: { prefer: "return=representation" },
        body: JSON.stringify({ ...patch, input_revision: item.input_revision + 1, updated_at: new Date().toISOString() }),
      })
      return rows[0] ?? null
    },
    commit(item, status, receipt, state, row, actor, personId) {
      return rest(c, "rpc/commit_playbook_import", { method: "POST", body: JSON.stringify({
        p_club: item.club_id, p_id: item.id, p_revision: item.input_revision, p_status: status, p_receipt: receipt,
        p_from: row.version, p_state: state, p_name: row.name, p_actor: actor, p_person: personId,
      }) })
    },
    async archive(item, original) {
      const res = await fetch(`${object}/${objectKey(item)}`, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
        headers: serverHeaders(c, { "content-type": item.mime, "x-upsert": "false", ...metadata }),
        body: Buffer.from(original.bytes),
      })
      if (res.ok) return
      if (res.status === 400 || res.status === 409) {
        // A lost upload response can leave the immutable object present. Only identical bytes may complete the retry.
        await readPlaybookOriginal(c, item)
        return
      }
      throw new SupabaseError("Private original upload failed")
    },
    async originalUrl(item) {
      const res = await fetch(`${object}/sign/${objectKey(item)}`, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
        headers: serverHeaders(c, metadata), body: JSON.stringify({ expiresIn: 60 }),
      })
      if (!res.ok) throw new SupabaseError("Private original signing failed")
      const body = await res.json() as { signedURL?: unknown }
      const path = body.signedURL
      if (typeof path !== "string" || !path.startsWith(`/object/sign/${objectKey(item)}?token=`)) throw new SupabaseError("Private original signing failed")
      const url = new URL(`/storage/v1${path}`, c.url)
      url.searchParams.set("download", item.name)
      return url.href
    },
  }
}

export async function readPlaybookOriginal(c: SupabaseConfig, item: StoredImport): Promise<Original> {
  const res = await fetch(`${c.url}/storage/v1/object/authenticated/${objectKey(item)}`, {
    redirect: "error", signal: AbortSignal.timeout(10_000), headers: serverHeaders(c),
  })
  if (!res.ok) throw new SupabaseError("Private original read failed")
  const bytes = await boundedBody(res, IMPORT_FILE_BYTES)
  if (digest(bytes) !== item.sha256) throw new SupabaseError("Private original failed its integrity check")
  return { bytes, name: item.name, mime: item.mime }
}
