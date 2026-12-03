import type { Action } from "../../data/store"
import type { ActionsResponse, ClubError, ClubSnapshot, CreateRequest, LoadResponse, MeResponse, SeatsResponse } from "../contract"

/** The browser's calls to /api/club/* (server migration step 1). Each carries the signed-in account's access token. */

export class ClubApiError extends Error {
  status: number
  reason: ClubError["reason"] | "network"
  constructor(status: number, reason: ClubApiError["reason"], message: string) { super(message); this.status = status; this.reason = reason }
}

export interface ClubApi {
  me(): Promise<MeResponse>
  load(clubId: string, since?: number): Promise<LoadResponse>
  actions(clubId: string, actions: Action[]): Promise<ActionsResponse>
  create(action: CreateRequest["action"]): Promise<{ ok: true; snapshot: ClubSnapshot }>
  seats(invite: string): Promise<SeatsResponse>
  join(invite: string, person: string): Promise<{ ok: true; snapshot: ClubSnapshot }>
}

const WAIT_MS = 20_000

export function clubApi(token: () => Promise<string | null>, base = "/api/club"): ClubApi {
  async function call<T>(path: string, body?: unknown): Promise<T> {
    const t = await token()
    if (!t) throw new ClubApiError(401, "signin", "Sign in again to continue.")
    let res: Response
    try {
      res = await fetch(`${base}/${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers: { authorization: `Bearer ${t}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(WAIT_MS),
      })
    } catch {
      throw new ClubApiError(0, "network", "Platypus could not reach the server.")
    }
    let data: unknown = null
    try { data = await res.json() } catch { /* not JSON: handled below */ }
    if (res.ok && data && typeof data === "object" && (data as { ok?: unknown }).ok === true) return data as T
    const e = (data ?? {}) as Partial<ClubError>
    throw new ClubApiError(res.status, e.reason ?? (res.status === 401 ? "signin" : "unavailable"), typeof e.message === "string" ? e.message : "The server could not answer. Try again in a moment.")
  }
  return {
    me: () => call("me"),
    load: (clubId, since) => call(`load?club=${encodeURIComponent(clubId)}${since === undefined ? "" : `&since=${since}`}`),
    actions: (clubId, actions) => call("actions", { clubId, actions }),
    create: action => call("create", { action }),
    seats: invite => call(`seats?invite=${encodeURIComponent(invite)}`),
    join: (invite, person) => call("join", { invite, person }),
  }
}
