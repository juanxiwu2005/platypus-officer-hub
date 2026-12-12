import type { Config } from "@netlify/functions"
import { BadRequest, json, readJSON, TooManyRequests } from "../lib/http.mts"
import { supabaseConfig, SupabaseError } from "../lib/supabase.mts"
import { supabaseUsageDb } from "../lib/usageStorage.mts"
import { handleUsage } from "../../src/server/usage/ingest.ts"
import { usageMode } from "../../src/server/usage/contract.ts"

const rejected = (status: number, reason: string, message: string) => json({ ok: false, reason, message }, status)
const USAGE_MAX_BYTES = 16_384

/**
 * POST /api/usage: the browser's usage events for the club pilot (src/server/usage/ingest.ts, docs/usage-tracking/PLAN.md).
 * Off unless PLATYPUS_USAGE_TRACKING is "test" or "on"; then a signed-in member's events are stored for their own club.
 */
export default async (req: Request) => {
  if (req.method !== "POST") return rejected(405, "invalid", "Use POST.")
  const mode = usageMode()
  if (mode === "off") return json({ ok: true, recording: false })
  const config = supabaseConfig()
  if (!config) return rejected(503, "unavailable", "Usage recording is unavailable on this preview.")
  const auth = req.headers.get("authorization") ?? ""
  const token = /^Bearer [\w.-]{20,4096}$/.test(auth) ? auth.slice(7) : null
  if (!token) return rejected(401, "signin", "Sign in again to continue.")
  try {
    const body = await readJSON(req, USAGE_MAX_BYTES)
    const reply = await handleUsage({ token, body, now: Date.now() }, supabaseUsageDb(config), mode)
    return json(reply.body, reply.status)
  } catch (error) {
    if (error instanceof BadRequest) return rejected(400, "invalid", error.message)
    if (error instanceof TooManyRequests) return rejected(429, "rate_limited", error.message)
    // PGRST202 / PGRST205: the usage functions or tables are not installed yet (migration not applied), so nothing is recorded.
    if (error instanceof SupabaseError && (error.code === "PGRST202" || error.code === "PGRST205")) return json({ ok: true, recording: false })
    // Never pass Supabase's own error text on: it can name tables or keys.
    console.error("usage request failed")
    return rejected(503, "unavailable", "Usage recording is unavailable. Try again later.")
  }
}

export const config: Config = { path: "/api/usage" }
