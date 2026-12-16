import type { Action, TestToolKind } from "../../data/store"
import type { SubmissionHistoryFile, SubmissionHistoryPage, SubmissionHistoryQuery } from "../../taskDetails/contracts"
import { PlaybookImportError, type ImportRequest } from "./playbookImport"
import { sameSession } from "./sessionLifetime"
import type { ActionsRequest, ActionsResponse, BootstrapResponse, ClubError, ClubSnapshot, CreateRequest, LoadResponse, MeResponse, SeatsResponse, TestToolResponse } from "../contract"
import type { SharedTaskAttachment, TaskAttachment } from "../../taskDetails/contracts"
import type { PersonalTaskExportPage, PersonalTaskExportQuery } from "../../taskDetails/personalExportContracts"
import type { ClubBackupAuditPage, ClubBackupSnapshot } from "../clubBackup"

/** The browser's calls to /api/club/* (server migration step 1). Each carries the signed-in account's access token. */

export class ClubApiError extends Error {
  status: number
  /** "locked": the site itself refused the request (a Deploy Preview's Netlify sign-in lapsed), not Platypus's server. */
  reason: ClubError["reason"] | "network" | "locked"
  constructor(status: number, reason: ClubApiError["reason"], message: string, readonly retryAfterMs?: number) {
    super(message); this.status = status; this.reason = reason
  }
}

export interface ClubApi {
  clubBackup?: {
    snapshot(clubId: string): Promise<ClubBackupSnapshot>
    audit(clubId: string, version: number, through: string, before: ClubBackupAuditPage["next"]): Promise<ClubBackupAuditPage>
    verify(clubId: string, version: number, through: string): Promise<{ ok: true }>
  }
  playbookImport?: ImportRequest
  playbookCommunity?: ImportRequest
  uploadTaskFile?(clubId: string, nodeId: string, ownerVersion: number, file: TaskAttachment, bytes: Blob): Promise<SharedTaskAttachment>
  downloadTaskFile?(clubId: string, nodeId: string, attachmentId: string): Promise<Blob>
  taskSubmissions?(clubId: string, query: SubmissionHistoryQuery, actor?: string, signal?: AbortSignal): Promise<SubmissionHistoryPage>
  taskSubmissionFile?(clubId: string, query: SubmissionHistoryQuery, submissionId: string, fileId: string, actor?: string, signal?: AbortSignal): Promise<SubmissionHistoryFile>
  personalTaskExportPage?(clubId: string, query: PersonalTaskExportQuery, after?: string): Promise<PersonalTaskExportPage>
  personalTaskExportFile?(clubId: string, query: PersonalTaskExportQuery, nodeId: string, fileId: string): Promise<SubmissionHistoryFile>
  verifyPersonalTaskExport?(clubId: string, query: PersonalTaskExportQuery): Promise<{ ok: true }>
  me(): Promise<MeResponse>
  bootstrap(preferredClubId?: string, signal?: AbortSignal): Promise<BootstrapResponse>
  /** `actAs`: test-mode member switching, the person to load the club as (the server ignores it unless it allows it). */
  load(clubId: string, since?: number, actAs?: string, seat?: string): Promise<LoadResponse>
  /** `actAs`: test-mode member switching, the person to run the actions as (the server refuses it unless it allows it). */
  actions(clubId: string, actions: Action[], actAs: string | undefined, options: Pick<ActionsRequest, "expectedPersonId" | "atomic" | "mutationId">): Promise<ActionsResponse>
  create(action: CreateRequest["action"]): Promise<{ ok: true; snapshot: ClubSnapshot }>
  seats(invite: string, signal?: AbortSignal): Promise<SeatsResponse>
  sendHandoverInvite?(clubId: string, roleId: string, personId: string): Promise<{ outcome: "accepted" | "retry" | "not_allowed" }>
  join(invite: string, person: string, signal?: AbortSignal): Promise<{ ok: true; snapshot: ClubSnapshot }>
  /** The test tools (POST /test/reset, /test/fresh, /test/clock); `date` is the club date for the clock. */
  test(kind: TestToolKind, clubId: string, date?: string, actAs?: string): Promise<TestToolResponse>
}

function personalExportPath(club: string, query: PersonalTaskExportQuery, params: Record<string, string>) {
  return `personal-task-export?${new URLSearchParams({ club, scope: query.scope, revision: String(query.revision), ...params })}`
}

const WAIT_MS = 20_000
const IMPORT_WAIT_MS = 35_000

const LOCKED = "This preview site asks you to sign in to Netlify again. Reload the page to continue; you are still signed in to Platypus."

/** True when a 401 carries Platypus's own refusal (`{ ok: false, reason }`). Reads a copy, so the body stays readable. */
async function ownRefusal(res: Response): Promise<boolean> {
  try {
    const data: unknown = await res.clone().json()
    return Boolean(data) && typeof data === "object" && typeof (data as { reason?: unknown }).reason === "string"
  } catch { return false }
}

/**
 * `refresh` (optional) renews the access token. A request the server answers with 401 is sent once more if the same session
 * refreshed. A refused, ended or replaced session reaches the caller as "signin". An unreachable provider is a network error.
 * A 401 without Platypus's JSON `reason` comes from the site in front of the server and is "locked": no refresh, no replay.
 */
export function clubApi(token: () => Promise<string | null>, base = "/api/club", refresh?: (rejectedToken?: string) => Promise<"ok" | "gone" | "offline">): ClubApi {
  const offline = () => new ClubApiError(0, "network", "Platypus could not reach the server.")
  const signin = () => new ClubApiError(401, "signin", "Sign in again to continue.")
  async function call<T>(path: string, body?: unknown, { anonymous = false, retryOf, signal, upload, download }: {
    anonymous?: boolean; retryOf?: string; signal?: AbortSignal; upload?: { blob: Blob; name: string }; download?: boolean
  } = {}): Promise<T> {
    if (signal?.aborted) throw offline()
    let t = await token()
    if (signal?.aborted) throw offline()
    if (!t && !anonymous && refresh && !retryOf) {
      const r = await refresh()
      if (r === "offline") throw offline()
      if (r === "ok") t = await token()
    }
    if (signal?.aborted) throw offline()
    // A sign-out or a different signed-in account in another tab cannot authorize an earlier request's replay.
    if (retryOf && (!t || !sameSession(retryOf, t))) throw signin()
    if (!t && !anonymous) throw signin()
    const isPlaybookImport = path.startsWith("playbook-import")
    let res: Response
    try {
      const timeout = AbortSignal.timeout(isPlaybookImport ? IMPORT_WAIT_MS : WAIT_MS)
      const abort = signal && typeof AbortSignal.any === "function" ? AbortSignal.any([signal, timeout]) : timeout
      res = await fetch(`${base}/${path}`, {
        method: upload === undefined && body === undefined ? "GET" : "POST",
        headers: { ...(t ? { authorization: `Bearer ${t}` } : {}), ...(upload
          ? { "content-type": "application/octet-stream", "x-task-file-name": encodeURIComponent(upload.name) }
          : body === undefined ? {} : { "content-type": "application/json" }) },
        body: upload?.blob ?? (body === undefined ? undefined : JSON.stringify(body)),
        signal: abort,
      })
    } catch {
      throw offline()
    }
    if (signal?.aborted) throw offline()
    // Platypus's server always answers a 401 with its own JSON reason. A 401 without one comes from the site in front of it
    // (Netlify's team sign-in on a Deploy Preview): the Platypus session is fine, so never renew or sign out for it.
    if (res.status === 401 && !(await ownRefusal(res))) throw new ClubApiError(401, "locked", LOCKED)
    if (res.status === 401 && t && !retryOf && refresh) {
      const r = await refresh(t)
      if (r === "offline") throw offline()
      if (r === "ok") return call(path, body, { anonymous, retryOf: t, signal, upload, download })
    }
    if (res.ok && download) {
      if (res.headers.get("content-type")?.split(";")[0] !== "application/octet-stream"
        || res.headers.get("content-disposition")?.split(";")[0] !== "attachment") {
        throw new ClubApiError(503, "unavailable", "The server did not return the requested file.")
      }
      return await res.blob() as T
    }
    let data: unknown = null
    try { data = await res.json() } catch { /* not JSON: handled below */ }
    if (res.ok && data && typeof data === "object" && (data as { ok?: unknown }).ok === true) return data as T
    const e = (data ?? {}) as Partial<ClubError> & { reason?: string; conflicts?: unknown }
    if (isPlaybookImport) throw new PlaybookImportError({ ok: false, reason: e.reason ?? "unavailable",
      message: typeof e.message === "string" ? e.message : "The import service could not answer. Try again.",
      ...(Array.isArray(e.conflicts) ? { conflicts: e.conflicts.filter((entry): entry is string => typeof entry === "string") } : {}),
    })
    const fallbackReason = res.status === 401 ? "signin" : res.status === 400 || res.status === 413 ? "invalid" : "unavailable"
    const retryAfter = res.status === 429 ? Number(res.headers.get("retry-after")) * 1000 : 0
    throw new ClubApiError(res.status, e.reason ?? fallbackReason,
      typeof e.message === "string" ? e.message : "The server could not answer. Try again in a moment.",
      Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined)
  }
  const historyPath = (clubId: string, { nodeId, revision, scope, after }: SubmissionHistoryQuery, actor?: string, file?: { submission: string; file: string }) =>
    `task-submissions?${new URLSearchParams({ club: clubId, node: nodeId, revision: String(revision), scope,
      ...(actor ? { actAs: actor } : {}), ...(after ? { after } : {}), ...file })}`
  return {
    clubBackup: {
      snapshot: club => call(`backup?${new URLSearchParams({ club })}`),
      audit: (club, version, through, before) => call(`backup?${new URLSearchParams({
        op: "audit", club, version: String(version), through, ...(before ? { beforeAt: before.at, beforeId: before.id } : {}),
      })}`),
      verify: (club, version, through) => call(`backup?${new URLSearchParams({ op: "verify", club, version: String(version), through })}`),
    },
    playbookImport: (path, body) => call(path, body),
    playbookCommunity: (path, body) => call(path, body),
    uploadTaskFile: async (clubId, nodeId, ownerVersion, file, bytes) => {
      const result = await call<{ attachment?: SharedTaskAttachment }>(`task-files?${new URLSearchParams({
        club: clubId, node: nodeId, id: file.id, ownerVersion: String(ownerVersion),
      })}`, undefined, { upload: { blob: bytes, name: file.name } })
      const saved = result.attachment
      if (!saved || saved.id !== file.id || saved.name !== file.name || saved.size !== file.size || saved.storage !== "club") {
        throw new ClubApiError(503, "unavailable", "The server did not confirm the file upload.")
      }
      return { id: saved.id, name: saved.name, size: saved.size, storage: "club" }
    },
    downloadTaskFile: (clubId, nodeId, attachmentId) => call(`task-files?${new URLSearchParams({
      club: clubId, node: nodeId, id: attachmentId,
    })}`, undefined, { download: true }),
    personalTaskExportPage: (club, query, after) => call(personalExportPath(club, query, after ? { after } : {})),
    personalTaskExportFile: (club, query, node, file) => call(personalExportPath(club, query, { node, file })),
    verifyPersonalTaskExport: (club, query) => call(personalExportPath(club, query, { verify: "1" })),
    me: () => call("me"),
    taskSubmissions: (clubId, query, actor, signal) => call(historyPath(clubId, query, actor), undefined, { signal }),
    taskSubmissionFile: (clubId, query, submission, file, actor, signal) => call(historyPath(clubId, query, actor, { submission, file }), undefined, { signal }),
    bootstrap: (preferred, signal) => call(preferred ? `bootstrap?club=${encodeURIComponent(preferred)}` : "bootstrap", undefined, { signal }),
    load: (clubId, since, actAs, seat) => call(`load?${new URLSearchParams({
      club: clubId, ...(since === undefined ? {} : { since: String(since) }), ...(actAs ? { actAs } : {}), ...(seat ? { seat } : {}),
    })}`),
    actions: (clubId, actions, actAs, options) => call("actions", { clubId, actions, actAs, ...options }),
    create: action => call("create", { action }),
    // Readable before sign-in: an invite link shows its club's name and open seats first.
    seats: (invite, signal) => call(`seats?invite=${encodeURIComponent(invite)}`, undefined, { anonymous: true, signal }),
    join: (invite, person, signal) => call("join", { invite, person }, { signal }),
    sendHandoverInvite: (clubId, roleId, personId) => call("handover-invite", { clubId, roleId, personId }),
    test: (kind, clubId, date, actAs) => call(`test/${kind}`, { clubId, ...(date === undefined ? {} : { date }), ...(actAs ? { actAs } : {}) }),
  }
}
