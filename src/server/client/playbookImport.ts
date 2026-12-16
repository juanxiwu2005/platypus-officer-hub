import { IMPORT_FILE_BYTES, type ImportBatchResult, type ImportFailure, type ImportListResult, type ImportOriginalResult, type ImportSelection, type ImportSource, type ImportWireSource } from "../playbookImport/contract"
export type { ImportBatch, ImportCandidate, ImportSelection, ImportSource, ImportStatus, ImportSummary } from "../playbookImport/contract"

export class PlaybookImportError extends Error {
  readonly reason: string
  readonly conflicts?: string[]
  constructor(error: ImportFailure) { super(error.message); this.reason = error.reason; this.conflicts = error.conflicts }
}

export interface PlaybookImportClient {
  list(): Promise<ImportListResult>
  load(id: string): Promise<ImportBatchResult>
  submit(id: string, source: ImportSource): Promise<ImportBatchResult>
  retry(id: string): Promise<ImportBatchResult>
  publish(id: string, candidates: ImportSelection[]): Promise<ImportBatchResult>
  undo(id: string): Promise<ImportBatchResult>
  original(id: string): Promise<ImportOriginalResult>
}

export type ImportRequest = <T>(path: string, body?: unknown) => Promise<T>

export function playbookImportClient(call: ImportRequest, getClubId: () => string | null, refresh: () => Promise<void>, send = fetch): PlaybookImportClient {
  const club = () => {
    const id = getClubId()
    if (!id) throw new PlaybookImportError({ ok: false, reason: "not_member", message: "Join a club before importing handoff documents." })
    return id
  }
  const get = <T>(query?: Record<string, string>) => call<T>(`playbook-import?${new URLSearchParams({ club: club(), ...query })}`)
  const post = (op: string, id: string, fields?: object) => call<ImportBatchResult>("playbook-import", { clubId: club(), op, id, ...fields })
  async function dispatch(result: ImportBatchResult): Promise<ImportBatchResult> {
    const { dispatch: ticket, ...batchResult } = result
    if (!ticket) return batchResult
    try {
      const response = await send("/api/club/playbook-import/worker", {
        method: "POST", body: ticket.body, credentials: "same-origin", redirect: "error",
        headers: { "content-type": "application/json", "x-playbook-job": ticket.header },
        signal: AbortSignal.timeout(7_000),
      })
      if (response.status === 202) return batchResult
    } catch { /* The saved batch remains staged until its dispatch grace period elapses. */ }
    return { ...batchResult, batch: { ...batchResult.batch, error: "Processing could not start. Retry when this batch is ready." } }
  }
  return {
    list: () => get(),
    load: id => get({ id }),
    original: id => get({ id, original: "1" }),
    async submit(id, source) {
      let wire: ImportWireSource = source as ImportWireSource
      if (source.kind === "file") {
        if (source.file.size > IMPORT_FILE_BYTES) throw new PlaybookImportError({ ok: false, reason: "invalid", message: "Choose a file of up to 3 MB." })
        const bytes = new Uint8Array(await source.file.arrayBuffer())
        let contents = ""
        for (let i = 0; i < bytes.length; i += 0x4000) contents += String.fromCharCode(...bytes.subarray(i, i + 0x4000))
        wire = { kind: "file", name: source.file.name, mime: source.file.type, contentBase64: btoa(contents) }
      }
      return dispatch(await post("submit", id, { source: wire, approved: true }))
    },
    retry: async id => dispatch(await post("retry", id)),
    async publish(id, candidates) {
      const result = await post("publish", id, { candidates })
      await refresh()
      return result
    },
    async undo(id) {
      const result = await post("undo", id)
      await refresh()
      return result
    },
  }
}
