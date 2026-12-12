import type { Config } from "@netlify/functions"
import { handleCommunity } from "../../src/server/community/handler.ts"
import { supabaseConfig, SupabaseError } from "../lib/supabase.mts"
import { BadRequest, json, rateLimit, readJSON, TooManyRequests } from "../lib/http.mts"
import { supabasePlaybookCommunityDb } from "../lib/playbookCommunityStorage.mts"

const rejected = (status: number, reason: string, message: string) => json({ ok: false, reason, message }, status)

/** The shared ASU community library for the Playbook (src/server/community/handler.ts). */
export default async (req: Request) => {
  if (req.method !== "GET" && req.method !== "POST") return rejected(405, "invalid", "Use GET or POST.")
  const config = supabaseConfig()
  if (!config) return rejected(503, "unavailable", "The community library is unavailable on this preview.")
  const auth = req.headers.get("authorization") ?? ""
  const token = /^Bearer [\w.-]{20,4096}$/.test(auth) ? auth.slice(7) : null
  if (!token) return rejected(401, "signin", "Sign in to use the community library.")
  try {
    let body: unknown
    if (req.method === "POST") body = await readJSON(req, 4_096)
    else rateLimit(req)
    const reply = await handleCommunity({ method: req.method, token, body, query: new URL(req.url).searchParams, now: Date.now() },
      supabasePlaybookCommunityDb(config))
    return json(reply.body, reply.status)
  } catch (error) {
    if (error instanceof BadRequest) return rejected(400, "invalid", error.message)
    if (error instanceof TooManyRequests) return rejected(429, "rate_limited", error.message)
    // PGRST205: the table is not installed yet (migration 20261212000000 not applied), so the app keeps the preset library only.
    if (error instanceof SupabaseError && error.code === "PGRST205") return rejected(503, "unavailable", "The community library is not set up yet.")
    console.error("Playbook community request failed")
    return rejected(503, "unavailable", "The community library is unavailable. Try again later.")
  }
}

export const config: Config = { path: "/api/club/playbook-community" }
