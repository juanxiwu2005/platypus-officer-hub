import type { Config } from "@netlify/functions"
import { CLUB_BACKUP_PAGE_SIZE, handleClubBackup, type BackupAuditRow } from "../../src/server/clubBackup.ts"
import { fail, json, rateLimit, TooManyRequests } from "../lib/http.mts"
import { memberAccountEmails, rest, supabaseClubDb, supabaseConfig } from "../lib/supabase.mts"

export default async (request: Request) => {
  const config = supabaseConfig()
  if (!config) return json({ ok: false, reason: "unavailable", message: "Club backups are temporarily unavailable." }, 503)
  if (request.method !== "GET") return json({ ok: false, reason: "invalid", message: "Use GET." }, 405)
  const header = request.headers.get("authorization") ?? ""
  const token = /^Bearer [\w.-]{20,4096}$/.test(header) ? header.slice(7) : null
  try {
    rateLimit(request)
    const reply = await handleClubBackup(token, new URL(request.url).searchParams, supabaseClubDb(config), (club, through, cursor) => {
      const query = new URLSearchParams({
        select: "id,created_at,person_id,kind,detail",
        club_id: `eq.${club}`,
        created_at: `lte.${through}`,
        order: "created_at.desc,id.desc",
        limit: String(CLUB_BACKUP_PAGE_SIZE + 1),
      })
      if (cursor) query.set("or", `(created_at.lt.${cursor.at},and(created_at.eq.${cursor.at},id.lt.${cursor.id}))`)
      return rest<BackupAuditRow[]>(config, `audit_events?${query}`)
    }, Date.now(), (club, seats) => memberAccountEmails(config, club, seats))
    if (Buffer.byteLength(JSON.stringify(reply.body)) > 5_000_000) {
      return json({ ok: false, reason: "unavailable", message: "This club backup is too large to download at once." }, 413)
    }
    return json(reply.body, reply.status)
  } catch (error) {
    if (error instanceof TooManyRequests) return fail(error)
    return json({ ok: false, reason: "unavailable", message: "The club backup could not be downloaded." }, 503)
  }
}

export const config: Config = { path: "/api/club/backup" }
