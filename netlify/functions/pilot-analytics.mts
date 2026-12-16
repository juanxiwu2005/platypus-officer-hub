import type { Config } from "@netlify/functions"
import { PILOT_REPORT_LIMIT, PILOT_STUDY_VERSION, pilotCursor, pilotSample, validPilotId, type PilotStatus } from "../../src/pilot/contract.ts"
import { BadRequest, TooManyRequests, fail, json, rateLimit, readJSON } from "../lib/http.mts"
import { pseudonymousPilotReport, type StoredPilotReport } from "../lib/pilotAnalytics.mts"
import { rest, supabaseClubDb, supabaseConfig } from "../lib/supabase.mts"

const unavailable = () => json({ message: "Pilot analytics is unavailable." }, 404)
/** The switch is checked before any token, so this answer says nothing about the caller's account. */
const off = () => json({ message: "Pilot measurement has not been started on this server.", reason: "off" }, 404)
const notAdmin = () => json({ message: "Pilot analytics is unavailable for this account." }, 404)

export default async function pilotAnalytics(request: Request): Promise<Response> {
  const secret = process.env.PLATYPUS_PILOT_PSEUDONYM_KEY?.trim()
  if (process.env.PLATYPUS_PILOT_ANALYTICS !== "on" || !secret || secret.length < 32) return off()
  const db = supabaseConfig()
  if (!db) return unavailable()
  const token = /^Bearer (\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1]
  if (!token) return json({ message: "Sign in to continue." }, 401)
  const url = new URL(request.url)
  try {
    if (request.method === "GET") rateLimit(request)
    const user = await supabaseClubDb(db).userFromToken(token)
    if (!user || !validPilotId(user.id)) return json({ message: "Sign in to continue." }, 401)
    const rpc = <T,>(name: string, args: Record<string, unknown>) =>
      rest<T>(db, `rpc/${name}`, { method: "POST", body: JSON.stringify({ p_user: user.id, ...args }) })
    const view = url.searchParams.get("view")
    if (request.method === "GET" && (view === "usage" || view === "operations")) {
      const cursor = pilotCursor(url.searchParams)
      if (!cursor && (url.searchParams.has("before") || url.searchParams.has("id"))) throw new BadRequest("The page cursor is invalid.")
      const data = await rpc<StoredPilotReport | null>("pilot_report", { p_view: view,
        p_before: cursor?.before ?? null, p_id: cursor?.id ?? null, p_limit: PILOT_REPORT_LIMIT + 1 })
      return data ? json(pseudonymousPilotReport(secret, data)) : notAdmin()
    }
    const club = url.searchParams.get("club")
    if (!validPilotId(club)) throw new BadRequest("The pilot club is invalid.")
    if (request.method === "GET") return json(await rpc<PilotStatus>("pilot_status", { p_club: club }))
    if (request.method !== "POST") return json({ message: "This method is unavailable." }, 405)
    const input = await readJSON(request, 1_024)
    if (input.kind === "consent" && typeof input.enabled === "boolean" && input.version === PILOT_STUDY_VERSION) {
      return json(await rpc<PilotStatus>("pilot_consent", { p_club: club, p_enabled: input.enabled, p_version: PILOT_STUDY_VERSION }))
    }
    if (input.kind === "sample") {
      const sample = pilotSample(input.sample)
      if (!sample) throw new BadRequest("The usage sample is invalid.")
      const accepted = await rpc<boolean>("pilot_sample", { p_club: club, p_id: sample.id, p_area: sample.area,
        p_visible: sample.visible, p_active: sample.active, p_opened: sample.opened })
      return json({ accepted })
    }
    throw new BadRequest("The pilot action is invalid.")
  } catch (error) {
    if (error instanceof BadRequest || error instanceof TooManyRequests) return fail(error)
    return json({ message: "Pilot analytics could not load. Try again." }, 503)
  }
}

export const config: Config = { path: "/api/pilot-analytics" }
