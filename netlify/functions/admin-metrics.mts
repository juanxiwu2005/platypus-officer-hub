import type { Config } from "@netlify/functions"
import { blobDemoReader, handleAdminMetrics, supabaseAdminMetricsDb } from "../lib/adminMetrics.mts"
import { fail, json, rateLimit, TooManyRequests } from "../lib/http.mts"
import { supabaseConfig } from "../lib/supabase.mts"

/** The Business view of the operator page (/#/admin): aggregates only, for a verified pilot_admins account. See netlify/lib/adminMetrics.mts. */
export default async function adminMetrics(request: Request): Promise<Response> {
  if (request.method !== "GET") return json({ message: "This method is unavailable." }, 405)
  const db = supabaseConfig()
  if (!db) return json({ message: "The business view is unavailable." }, 404)
  const token = /^Bearer (\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1]
  if (!token) return json({ message: "Sign in to continue." }, 401)
  try {
    rateLimit(request)
    const reply = await handleAdminMetrics(token, supabaseAdminMetricsDb(db), blobDemoReader())
    return json(reply.body, reply.status)
  } catch (error) {
    if (error instanceof TooManyRequests) return fail(error)
    return json({ message: "The business view could not load. Try again." }, 503)
  }
}

export const config: Config = { path: "/api/admin-metrics" }
