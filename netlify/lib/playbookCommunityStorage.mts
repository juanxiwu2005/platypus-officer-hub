import type { ApprovedCommunityRow, CommunityDb, StoredCommunityEntry } from "../../src/server/community/handler.ts"
import { eq, rest, supabaseClubDb, SupabaseError, type SupabaseConfig } from "./supabase.mts"

/** Supabase storage for /api/club/playbook-community (supabase/migrations/20261212000000_playbook_community.sql). */

const columns = "id,club_id,club_name,person_id,answer_id,question_id,community_id,category,question,answer,status,created_at,reviewed_at"
const approvedColumns = "id,community_id,category,question,answer,created_at,reviewed_at"

async function count(c: SupabaseConfig, filter: string): Promise<number> {
  const res = await fetch(`${c.url}/rest/v1/playbook_community?select=id&${filter}`, {
    method: "HEAD",
    headers: { apikey: c.key, ...(c.key.startsWith("eyJ") ? { authorization: `Bearer ${c.key}` } : {}), prefer: "count=exact", range: "0-0" },
  })
  if (!res.ok) throw new SupabaseError(`Supabase REST ${res.status}`)
  const total = Number(res.headers.get("content-range")?.split("/")[1])
  return Number.isFinite(total) ? total : 0
}

export function supabasePlaybookCommunityDb(c: SupabaseConfig): CommunityDb {
  return {
    club: supabaseClubDb(c),
    async isAdmin(userId) {
      const rows = await rest<{ user_id: string }[]>(c, `community_admins?select=user_id&user_id=${eq(userId)}`)
      return rows.length > 0
    },
    approved: (limit, signal) => rest<ApprovedCommunityRow[]>(c, `playbook_community?select=${approvedColumns}&status=eq.approved&order=reviewed_at.desc&limit=${limit}`, { signal }),
    pending: limit => rest<StoredCommunityEntry[]>(c, `playbook_community?select=${columns}&status=eq.pending&order=created_at.asc&limit=${limit}`),
    clubEntries: clubId => rest(c, `playbook_community?select=answer_id,status&club_id=${eq(clubId)}&order=created_at.desc&limit=500`),
    async counts(clubId, since) {
      const [pending, recent] = await Promise.all([
        count(c, `club_id=${eq(clubId)}&status=eq.pending`),
        count(c, `club_id=${eq(clubId)}&created_at=gte.${encodeURIComponent(since)}`),
      ])
      return { pending, recent }
    },
    async insert(entry) {
      try {
        await rest(c, "playbook_community", { method: "POST", headers: { prefer: "return=minimal" }, body: JSON.stringify(entry) })
        return "ok"
      } catch (e) {
        if (e instanceof SupabaseError && e.code === "23505") return "exists"
        throw e
      }
    },
    async review(id, status, adminId, at) {
      const rows = await rest<{ id: string }[]>(c, `playbook_community?id=${eq(id)}&status=eq.pending`, {
        method: "PATCH", headers: { prefer: "return=representation" },
        body: JSON.stringify({ status, reviewed_by: adminId, reviewed_at: at, updated_at: at }),
      })
      return rows.length > 0
    },
  }
}
