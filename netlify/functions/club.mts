import type { Config, Context } from "@netlify/functions"
import { BadRequest, fail as failure, json, rateLimit, readJSON, TooManyRequests } from "../lib/http.mts"
import { SupabaseError, supabaseClubDb, supabaseConfig } from "../lib/supabase.mts"
import { MAX_REQUEST_BYTES, TEST_TOOLS_ENV, TEST_VIEW_AS_ENV } from "../../src/server/contract.ts"
import { fail, handleClub, type ClubOp } from "../../src/server/handler.ts"

/**
 * Shared club storage (server migration step 1, docs/server-migration/PLAN.md): /api/club/me, /bootstrap, /load, /actions, /create, /join, /seats,
 * and the test tools /api/club/test/reset, /test/fresh and /test/clock (DECISIONS.md §10; off unless PLATYPUS_TEST_TOOLS=on).
 * Every request but /seats needs the Supabase access token of a signed-in account; src/server/handler.ts checks membership and runs
 * the app's rules as that person. Disabled (503) until SUPABASE_URL and SUPABASE_SECRET_KEY are set.
 */
const OPS: Record<string, { op: ClubOp; method: "GET" | "POST" }> = {
  me: { op: "me", method: "GET" },
  bootstrap: { op: "bootstrap", method: "GET" },
  load: { op: "load", method: "GET" },
  "task-submissions": { op: "task_submissions", method: "GET" },
  actions: { op: "actions", method: "POST" },
  create: { op: "create", method: "POST" },
  join: { op: "join", method: "POST" },
  seats: { op: "seats", method: "GET" },
  "test/reset": { op: "test_reset", method: "POST" },
  "test/fresh": { op: "test_fresh", method: "POST" },
  "test/clock": { op: "test_clock", method: "POST" },
}

export default async (req: Request, context?: Context) => {
  const config = supabaseConfig()
  if (!config) { const r = fail("unavailable"); return json(r.body, r.status) }
  const url = new URL(req.url)
  const name = url.pathname.replace(/^.*?\/api\/club\//, "")
  const route = Object.hasOwn(OPS, name) ? OPS[name] : undefined
  if (!route) return json({ ok: false, reason: "invalid", message: "Unknown club request." }, 404)
  if (req.method !== route.method) return json({ ok: false, reason: "invalid", message: `Use ${route.method}.` }, 405)
  const auth = req.headers.get("authorization") ?? ""
  const token = /^Bearer [\w.-]{20,4096}$/.test(auth) ? auth.slice(7) : null
  try {
    let body: unknown
    if (route.method === "POST") body = await readJSON(req, MAX_REQUEST_BYTES)
    else rateLimit(req)
    // Test switches: off unless this deploy context sets them to "on" (Deploy previews only, never production; DECISIONS.md §11.8).
    // PLATYPUS_TEST_TOOLS allows the test tools and member switching in test clubs; PLATYPUS_TEST_VIEW_AS is the legacy switch for member switching alone.
    const production = (context?.deploy?.context ?? process.env.CONTEXT) === "production"
    const testViewAs = !production && process.env[TEST_VIEW_AS_ENV] === "on"
    const testTools = !production && process.env[TEST_TOOLS_ENV] === "on"
    const reply = await handleClub({ op: route.op, token, body, query: url.searchParams, now: Date.now(), testViewAs, testTools }, supabaseClubDb(config, { testTools }))
    return json(reply.body, reply.status)
  } catch (e) {
    if (e instanceof BadRequest) return json({ ok: false, reason: "invalid", message: e.message }, 400)
    if (e instanceof TooManyRequests) return failure(e)
    // Never pass Supabase's own error text on: it can name tables or keys.
    if (e instanceof SupabaseError) console.error("club storage:", e.message)
    else console.error("club request failed")
    const r = fail("unavailable")
    return json(r.body, r.status)
  }
}

export const config: Config = { path: ["/api/club/me", "/api/club/bootstrap", "/api/club/load", "/api/club/task-submissions", "/api/club/actions", "/api/club/create", "/api/club/join", "/api/club/seats", "/api/club/test/reset", "/api/club/test/fresh", "/api/club/test/clock"] }
