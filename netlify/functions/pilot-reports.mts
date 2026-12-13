import type { Config } from "@netlify/functions"
import { fail, json, rateLimit, TooManyRequests } from "../lib/http.mts"
import { handlePilotReports, supabasePilotReportsDb } from "../lib/pilotReports.mts"
import { supabaseConfig } from "../lib/supabase.mts"

/**
 * The "Reported answers" view of the operator page (/#/admin). Independent of PLATYPUS_PILOT_ANALYTICS: see
 * netlify/lib/pilotReports.mts and docs/server-migration/PILOT_ANALYTICS.md.
 */
export default async function pilotReports(request: Request): Promise<Response> {
  if (request.method !== "GET") return json({ message: "This method is unavailable." }, 405)
  const db = supabaseConfig()
  if (!db) return json({ message: "Reported answers are unavailable." }, 404)
  const token = /^Bearer (\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1]
  if (!token) return json({ message: "Sign in to continue." }, 401)
  try {
    rateLimit(request)
    const reply = await handlePilotReports(token, supabasePilotReportsDb(db), process.env.PLATYPUS_PILOT_PSEUDONYM_KEY?.trim() || null)
    return json(reply.body, reply.status)
  } catch (error) {
    if (error instanceof TooManyRequests) return fail(error)
    return json({ message: "Reported answers could not load. Try again." }, 503)
  }
}

export const config: Config = { path: "/api/pilot-reports" }
