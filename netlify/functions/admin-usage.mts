import type { Config } from "@netlify/functions"
import { handleAdminUsage, type AdminClub } from "../../src/server/usage/admin.ts"
import { eq, rest, supabaseClubDb, supabaseConfig, SupabaseError } from "../lib/supabase.mts"
import { json, rateLimit, TooManyRequests } from "../lib/http.mts"
import { supabaseUsageDb } from "../lib/usageStorage.mts"

const rejected = (status: number, reason: string, message: string) => json({ ok: false, reason, message }, status)

/**
 * Salt for the pseudonyms in CSV exports. A deploy should set PLATYPUS_EXPORT_SALT to a long random secret; without it the fixed
 * fallback below still hides raw ids in a file, but anyone who knows this source could recompute a pseudonym from a known id.
 */
const FALLBACK_SALT = "platypus-usage-export-v1"

/** The platform owner's usage dashboard and CSV exports (src/server/usage/admin.ts). */
export default async (req: Request) => {
  if (req.method !== "GET") return rejected(405, "invalid", "Use GET.")
  const config = supabaseConfig()
  if (!config) return rejected(503, "unavailable", "Usage data is unavailable on this preview.")
  const auth = req.headers.get("authorization") ?? ""
  const token = /^Bearer [\w.-]{20,4096}$/.test(auth) ? auth.slice(7) : null
  if (!token) return rejected(401, "signin", "Sign in first.")
  try {
    rateLimit(req)
    const clubs = supabaseClubDb(config)
    const db = {
      ...supabaseUsageDb(config),
      loadClubState: async (id: string) => (await clubs.loadClub(id))?.state ?? null,
      clubIds: (includeTest: boolean) =>
        rest<AdminClub[]>(config, `clubs?select=id,name,is_test${includeTest ? "" : `&is_test=${eq("false")}`}&order=created_at.asc&limit=1000`),
    }
    const salt = process.env.PLATYPUS_EXPORT_SALT?.trim() || FALLBACK_SALT
    const reply = await handleAdminUsage({ token, query: new URL(req.url).searchParams, now: Date.now() }, db, { salt })
    if (reply.kind === "csv") return new Response(reply.text, { status: reply.status, headers: reply.headers })
    return json(reply.body, reply.status)
  } catch (error) {
    if (error instanceof TooManyRequests) return rejected(429, "rate_limited", error.message)
    // PGRST202 (function missing) or PGRST205 (table missing): migration 20261212020000_usage_tracking.sql is not applied yet.
    if (error instanceof SupabaseError && (error.code === "PGRST202" || error.code === "PGRST205")) {
      return rejected(503, "not_set_up", "Usage tracking is not set up yet.")
    }
    console.error("Admin usage request failed")
    return rejected(503, "unavailable", "Usage data is unavailable. Try again later.")
  }
}

export const config: Config = { path: "/api/admin/usage" }
