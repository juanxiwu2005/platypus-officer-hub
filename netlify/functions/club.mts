import type { Config, Context } from "@netlify/functions"
import { BadRequest, fail as failure, json, rateLimit, readJSON, TooManyRequests } from "../lib/http.mts"
import { SupabaseError, supabaseClubDb, supabaseConfig } from "../lib/supabase.mts"
import { MAX_REQUEST_BYTES, TEST_TOOLS_ENV, TEST_VIEW_AS_ENV } from "../../src/server/contract.ts"
import { fail, handleClub, type ClubOp } from "../../src/server/handler.ts"
import { TASK_FILE_READS_ENV, TASK_FILES_ENV } from "../../src/taskDetails/contracts.ts"
import { MAX_FILE_BYTES } from "../../src/taskDetails/data.ts"
import { handleTaskFile } from "../../src/server/taskFiles.ts"
import { boundedBody } from "../lib/playbookImportStorage.mts"
import { supabaseTaskFiles } from "../lib/taskFileStorage.mts"
import { assignmentEmailConfig, mailConfig } from "../lib/assignmentEmail.mts"
import { testClubsOnly } from "../lib/reminderEmail.mts"
import { sendHandoverInvitation } from "../lib/handoverMail.mts"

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
  "personal-task-export": { op: "personal_task_export", method: "GET" },
  actions: { op: "actions", method: "POST" },
  create: { op: "create", method: "POST" },
  join: { op: "join", method: "POST" },
  "handover-invite": { op: "handover_invite", method: "POST" },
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
  const fileRoute = name === "task-files"
  if (!route && !fileRoute) return json({ ok: false, reason: "invalid", message: "Unknown club request." }, 404)
  if (route && req.method !== route.method)
    return json({ ok: false, reason: "invalid", message: `Use ${route.method}.` }, 405)
  if (fileRoute && !["GET", "POST"].includes(req.method))
    return json({ ok: false, reason: "invalid", message: "Use GET or POST." }, 405)
  const auth = req.headers.get("authorization") ?? ""
  const token = /^Bearer [\w.-]{20,4096}$/.test(auth) ? auth.slice(7) : null
  try {
    // Test switches: off unless this deploy context sets them to "on" (Deploy previews only, never production; DECISIONS.md §11.8).
    // PLATYPUS_TEST_TOOLS allows the test tools and member switching in test clubs; PLATYPUS_TEST_VIEW_AS is the legacy switch for member switching alone.
    const production = (context?.deploy?.context ?? process.env.CONTEXT) === "production"
    const testViewAs = !production && process.env[TEST_VIEW_AS_ENV] === "on"
    const testTools = !production && process.env[TEST_TOOLS_ENV] === "on"
    const assignmentEmail = !!assignmentEmailConfig()
    // Handover invitations use the same switch and test limits as assignment email (Juanxi 2026-12-12: one setting for every
    // email; PLATYPUS_MAIL_ALLOWLIST limits sending while testing, production drops it). No separate handover variable.
    const handoverMail = assignmentEmailConfig()
    // The daily reminder worker's switch: snapshots say whether it emails this club, so the app never promises automatic email
    // that this deployment does not send.
    const reminderMail = mailConfig("PLATYPUS_REMINDER_EMAIL")
    // Every switch that depends on clubs.is_test reads it (member switching is allowed only in test clubs).
    const db = supabaseClubDb(config, { testTools: testTools || testViewAs || assignmentEmail || !!handoverMail || !!reminderMail })
    db.assignmentEmail = assignmentEmail
    db.reminderEmail = reminderMail ? { testClubsOnly: testClubsOnly(reminderMail) } : undefined
    if (handoverMail) db.sendHandoverMail = request => sendHandoverInvitation(config, handoverMail, request)
    db.taskFileUploads = process.env[TASK_FILES_ENV] === "on"
    if (db.taskFileUploads || process.env[TASK_FILE_READS_ENV] === "on") db.taskFiles = supabaseTaskFiles(config)
    if (fileRoute) {
      rateLimit(req)
      if (!db.taskFiles || !token) {
        const denied = await handleTaskFile({ token, query: url.searchParams }, db)
        return json(denied.body, denied.status)
      }
      if (req.method === "POST" && !db.taskFileUploads) return json({ ok: false, reason: "unavailable", message: "New task file uploads are paused." }, 503)
      const content = req.method === "POST" ? await boundedBody(req, MAX_FILE_BYTES).catch(e => {
        if (e instanceof RangeError) throw new BadRequest("Choose a file up to 2 MB.")
        throw e
      }) : undefined
      let name: string | undefined
      if (content) {
        try { name = decodeURIComponent(req.headers.get("x-task-file-name") ?? "") }
        catch { throw new BadRequest("Choose a file with a valid name.") }
      }
      const file = await handleTaskFile({ token, query: url.searchParams, content, name }, db)
      if (!file.download) return json(file.body, file.status)
      if (!(file.body instanceof Uint8Array)) throw new Error("Unrecognized shared file body")
      return new Response(Buffer.from(file.body), { status: file.status, headers: {
        "content-type": "application/octet-stream", "content-disposition": "attachment",
        "cache-control": "private, no-store", "x-content-type-options": "nosniff",
      } })
    }
    if (!route) return json({ ok: false, reason: "invalid", message: "Unknown club request." }, 404)
    let body: unknown
    if (route.method === "POST") {
      if (route.op === "handover_invite") rateLimit(req)
      body = await readJSON(req, MAX_REQUEST_BYTES)
    }
    else rateLimit(req)
    const reply = await handleClub({ op: route.op, token, body, query: url.searchParams, now: Date.now(), testViewAs, testTools }, db)
    return json(reply.body, reply.status)
  } catch (e) {
    if (e instanceof BadRequest) return json({ ok: false, reason: "invalid", message: e.message }, 400)
    if (e instanceof TooManyRequests) return failure(e)
    if (name === "actions" && e instanceof SupabaseError && e.code === "22023") {
      const r = fail("invalid")
      return json(r.body, r.status)
    }
    // Never pass Supabase's own error text on: it can name tables or keys.
    if (e instanceof SupabaseError) console.error("club storage:", e.message)
    else console.error("club request failed")
    const r = fail("unavailable")
    return json(r.body, r.status)
  }
}

export const config: Config = { path: ["/api/club/me", "/api/club/bootstrap", "/api/club/load", "/api/club/task-submissions", "/api/club/personal-task-export", "/api/club/actions", "/api/club/create", "/api/club/join", "/api/club/handover-invite", "/api/club/seats", "/api/club/test/reset", "/api/club/test/fresh", "/api/club/test/clock", "/api/club/task-files"] }
