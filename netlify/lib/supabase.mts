import type { DemoState } from "../../src/data/types.ts"
import type { ClubDb, ClubRow, ClubVersion, MemberRow } from "../../src/server/handler.ts"
import type { HistorySource } from "../../src/server/taskSubmissionHistory.ts"
import type { TaskExportSource } from "../../src/server/personalTaskExport.ts"

/**
 * Supabase for /api/club/* (server migration step 1). Plain fetch, no client library. The secret key stays on the server:
 * it is read from SUPABASE_SECRET_KEY (or the legacy SUPABASE_SERVICE_ROLE_KEY) and sent only to SUPABASE_URL, in the `apikey`
 * header; Supabase's gateway turns it into the server role. Never log it or return it.
 */

export interface SupabaseConfig { url: string; key: string }

export function supabaseConfig(env: (name: string) => string | undefined = name => process.env[name]): SupabaseConfig | null {
  const url = (env("SUPABASE_URL") ?? "").trim().replace(/\/+$/, "")
  const key = (env("SUPABASE_SECRET_KEY") ?? env("SUPABASE_SERVICE_ROLE_KEY") ?? "").trim()
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url) || !key) return null
  return { url, key }
}

/** A legacy service-role key is a JWT and is also sent as the bearer; a new secret key (sb_secret_...) must not be. */
export const serverHeaders = (c: SupabaseConfig, extra: Record<string, string> = {}): Record<string, string> => ({
  apikey: c.key,
  ...(c.key.startsWith("eyJ") ? { authorization: `Bearer ${c.key}` } : {}),
  "content-type": "application/json",
  ...extra,
})

export class SupabaseError extends Error {
  constructor(message: string, readonly code?: string) { super(message) }
}

export async function rest<T>(c: SupabaseConfig, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${c.url}/rest/v1/${path}`, { ...init, headers: { ...serverHeaders(c), ...(init.headers as Record<string, string> | undefined) } })
  if (!res.ok) {
    const error = await res.json().catch(() => null) as { code?: unknown } | null
    throw new SupabaseError(`Supabase REST ${res.status}`, typeof error?.code === "string" ? error.code : undefined)
  }
  const text = await res.text()
  return (text ? JSON.parse(text) : null) as T
}

export const eq = (value: string) => `eq.${encodeURIComponent(value)}`

const ACCOUNT_EMAIL_BATCH = 8
/** One slow Auth read must not hold the whole backup past the function's time limit: it stays null instead. */
export const ACCOUNT_EMAIL_WAIT_MS = 4_000
/** The whole lookup shares one deadline: seats not read by then stay null and the backup still downloads. */
export const ACCOUNT_EMAILS_TOTAL_MS = 6_000
/** Above this many seats the backup lists members without the Auth lookup (one Auth read per seat). */
const MAX_ACCOUNT_EMAILS = 200

async function accountEmail(c: SupabaseConfig, userId: string, all: AbortSignal): Promise<string | null> {
  try {
    const res = await fetch(`${c.url}/auth/v1/admin/users/${encodeURIComponent(userId)}`,
      { headers: serverHeaders(c), signal: AbortSignal.any([AbortSignal.timeout(ACCOUNT_EMAIL_WAIT_MS), all]) })
    if (!res.ok) return null
    const user = await res.json() as { email?: unknown }
    return typeof user.email === "string" && user.email ? user.email : null
  } catch { return null }
}

/**
 * The President's club backup (src/server/clubBackup.ts): each current seat's sign-in email, read with Supabase Auth's admin API
 * (server key only), keyed by seat. Only seats in `wanted` are read, eight at a time; an address that cannot be read stays null.
 */
export async function memberAccountEmails(c: SupabaseConfig, clubId: string, wanted?: ReadonlySet<string>, totalMs = ACCOUNT_EMAILS_TOTAL_MS): Promise<Map<string, string | null>> {
  const rows = (await rest<{ user_id: string; person_id: string }[]>(c, `club_members?select=user_id,person_id&club_id=${eq(clubId)}`))
    .filter(row => !wanted || wanted.has(row.person_id))
  const emails = new Map<string, string | null>()
  if (rows.length > MAX_ACCOUNT_EMAILS) return emails
  const all = AbortSignal.timeout(totalMs)
  for (let i = 0; i < rows.length && !all.aborted; i += ACCOUNT_EMAIL_BATCH) {
    const batch = rows.slice(i, i + ACCOUNT_EMAIL_BATCH)
    const found = await Promise.all(batch.map(row => accountEmail(c, row.user_id, all)))
    batch.forEach((row, n) => emails.set(row.person_id, found[n]))
  }
  return emails
}

function fullLegacyWorkspace(row: ClubRow): ClubRow {
  if (!Array.isArray(row.state?.nodes)) throw new SupabaseError("Club storage requires assembled reads")
  return row
}

/**
 * `testTools`: PLATYPUS_TEST_TOOLS is on, so clubs are read with their `is_test` mark. Off, the column is not asked for, so the
 * club API keeps working on a database without migration 20261205000000.
 */
export function supabaseClubDb(c: SupabaseConfig, options: { testTools?: boolean; assembledStorage?: boolean } = {}): ClubDb {
  const columns = `id,name,invite_code,state,version,timezone${options.testTools ? ",is_test" : ""}`
  const assembledStorage = options.assembledStorage ?? (process.env.PLATYPUS_STORAGE_READS === "assembled")
  const workspace = <T,>(rpc: string, body: object) => rest<T>(c, `rpc/${rpc}`, { method: "POST", body: JSON.stringify(body) })
  return {
    async userFromToken(token) {
      const res = await fetch(`${c.url}/auth/v1/user`, { headers: { apikey: c.key, authorization: `Bearer ${token}` } })
      if (res.status === 401 || res.status === 403) return null
      if (!res.ok) throw new SupabaseError(`Supabase Auth ${res.status}`)
      const user = await res.json() as { id?: unknown; email?: unknown; email_confirmed_at?: unknown }
      const email = typeof user.email === "string" ? user.email : null
      return typeof user.id === "string" ? { id: user.id, email,
        verifiedEmail: typeof user.email_confirmed_at === "string" && user.email_confirmed_at ? email : null,
      } : null
    },
    async personalTaskExportSource(userId, clubId, read) {
      try {
        return await rest<TaskExportSource | null>(c, "rpc/club_personal_task_export", {
          method: "POST",
          body: JSON.stringify({
            p_user: userId, p_club: clubId, p_revision: read.revision, p_after_node: read.after?.[0] ?? null,
            p_after_record: read.after?.[1] ?? null, p_node: read.file?.nodeId ?? null, p_file: read.file?.fileId ?? null,
            p_verify: read.verify === true,
          }),
        })
      } catch (e) {
        if (e instanceof SupabaseError && e.code === "PGRST202") return undefined
        throw e
      }
    },
    async memberships(userId) {
      const rows = await rest<(MemberRow & { clubs: { name: string } | null })[]>(c, `club_members?select=club_id,person_id,is_admin,clubs(name)&user_id=${eq(userId)}&order=joined_at.asc`)
      return rows.map(r => ({ club_id: r.club_id, person_id: r.person_id, is_admin: r.is_admin, name: r.clubs?.name ?? "" }))
    },
    async membership(userId, clubId) {
      const rows = await rest<MemberRow[]>(c, `club_members?select=club_id,person_id,is_admin&user_id=${eq(userId)}&club_id=${eq(clubId)}`)
      return rows[0] ?? null
    },
    async bootstrapMemberships(userId) {
      if (assembledStorage) return workspace<(MemberRow & { club: ClubRow })[]>("club_workspace_for_member", { p_user: userId })
      const rows = await rest<(MemberRow & { clubs: ClubRow })[]>(c, `club_members?select=club_id,person_id,is_admin,clubs!inner(${columns})&user_id=${eq(userId)}&order=joined_at.asc`)
      return rows.map(({ clubs, ...member }) => ({ ...member, club: fullLegacyWorkspace(clubs) }))
    },
    async memberClubVersion(userId, clubId) {
      const [row] = await rest<(MemberRow & { clubs: ClubVersion })[]>(c,
        `club_members?select=club_id,person_id,is_admin,clubs!inner(version,timezone,today:state->>today)&user_id=${eq(userId)}&club_id=${eq(clubId)}`)
      if (!row) return null
      const { clubs, ...member } = row
      return { ...member, club: clubs }
    },
    async memberSetupPending(userId, clubId) {
      const [row] = await rest<{ person_id: string; clubs: { people: DemoState["people"] | null } }[]>(c,
        `club_members?select=person_id,clubs!inner(people:state->people)&user_id=${eq(userId)}&club_id=${eq(clubId)}`)
      const person = row?.clubs.people?.find(entry => entry.id === row.person_id)
      return person ? person.accountSetup === "member" || !person.setupCompletedOn : null
    },
    async taskSubmissionSource(userId, clubId, read) {
      try {
        return await rest<HistorySource | null>(c, "rpc/club_task_submission_history", {
          method: "POST",
          body: JSON.stringify({ p_user: userId, p_club: clubId, p_node: read.nodeId, p_revision: read.revision,
            p_actor: read.actor ?? null, p_after: read.after ?? null, p_submission: read.file?.submissionId ?? null, p_file: read.file?.fileId ?? null }),
        })
      } catch (e) {
        if (e instanceof SupabaseError && e.code === "PGRST202") return undefined
        throw e
      }
    },
    async loadClub(clubId) {
      if (assembledStorage) return workspace<ClubRow | null>("club_workspace_by_id", { p_club: clubId })
      const rows = await rest<ClubRow[]>(c, `clubs?select=${columns}&id=${eq(clubId)}`)
      return rows[0] ? fullLegacyWorkspace(rows[0]) : null
    },
    async clubByInvite(invite) {
      if (assembledStorage) return workspace<ClubRow | null>("club_workspace_by_invite", { p_invite: invite })
      const rows = await rest<ClubRow[]>(c, `clubs?select=${columns}&invite_code=${eq(invite)}`)
      return rows[0] ? fullLegacyWorkspace(rows[0]) : null
    },
    async saveClub(clubId, fromVersion, state: DemoState, name, audit) {
      // The database function writes only while the version is still fromVersion (compare and swap) and stores the audit row in
      // the same transaction. It returns the new version, or null when somebody saved first. p_acting_as (test-mode member
      // switching) is sent only when set, so saves keep working on a database without migration 20261203020000.
      const rpc = audit.attachmentIds?.length ? "rpc/save_club_with_task_files" : "rpc/save_club"
      const version = await rest<number | null>(c, rpc, {
        method: "POST",
        body: JSON.stringify({ p_club: clubId, p_from: fromVersion, p_state: state, p_name: name.slice(0, 200), p_actor: audit.userId, p_person: audit.personId, p_actions: audit.actions.slice(0, 20),
          ...(audit.attachmentIds?.length ? { p_files: audit.attachmentIds } : audit.actingAs ? { p_acting_as: audit.actingAs.slice(0, 100) } : {}),
        }),
      })
      return typeof version === "number"
    },
    async createClub(userId, name, invite, personId, state) {
      // Since migration 20261205010000 create_club also returns an outcome and refuses an account that already has a club. A
      // database without that migration returns no outcome: a club id then means the club was created.
      const rows = await rest<{ club_id: string | null; outcome?: string | null }[]>(c, "rpc/create_club", { method: "POST", body: JSON.stringify({ p_user: userId, p_name: name.slice(0, 200), p_invite: invite, p_person: personId, p_state: state }) })
      if (rows[0]?.outcome === "already_in_other_club") return { outcome: "already_in_other_club" }
      if (!rows[0]?.club_id) throw new SupabaseError("create_club returned no club")
      return { outcome: "created", clubId: rows[0].club_id }
    },
    async handoverInviteSeat(invite, userId) {
      try {
        const rows = await rest<{ club_id: string; club_name: string; person_id: string; person_name: string; role_name: string }[]>(
          c, "rpc/handover_invite_seat", { method: "POST", body: JSON.stringify({ p_invite: invite, p_user: userId ?? null }) })
        const row = rows[0]
        return row ? { clubId: row.club_id, club: row.club_name, personId: row.person_id, name: row.person_name, role: row.role_name } : null
      } catch (err) {
        if (!(err instanceof SupabaseError && (err.code === "PGRST202" || err.code === "42883"))) throw err
      }
      // The hosted database has the earlier join_club (20261212185401_join_named_successor) and not yet migration
      // 20261213015000_targeted_handover_invites, so handover_invite_seat is missing. Find the open handover in the stored club
      // instead, with the same conditions as handover_invitee, and join through the club's own invite: that join_club accepts the
      // named next officer of an open handover. The handler checks the confirmed sign-in address against `address` first.
      const filter = encodeURIComponent(JSON.stringify([{ inviteCode: invite }]))
      const [club] = await rest<ClubRow[]>(c, `clubs?select=${columns}&state->handoffRoles=cs.${filter}&limit=1`)
      if (!club || !Array.isArray(club.state?.handoffRoles) || !Array.isArray(club.state.people)) return null
      const record = club.state.handoffRoles.find(entry => entry.inviteCode === invite && entry.completed === false)
      const person = record && club.state.people.find(entry => entry.id === record.incomingId && entry.incomingFor === record.roleId && !entry.leftOn)
      const address = person?.email?.trim().toLowerCase()
      if (!record || !person || !address) return null
      const holders = await rest<{ user_id: string }[]>(c, `club_members?select=user_id&club_id=${eq(club.id)}&person_id=${eq(person.id)}`)
      if (holders.some(holder => holder.user_id !== userId)) return null
      return { clubId: club.id, club: club.name, personId: person.id, name: person.name,
        role: club.state.roles?.find(role => role.id === record.roleId)?.displayName ?? "", joinInvite: club.invite_code, address }
    },
    async joinClub(userId, invite, personId) {
      const rows = await rest<{ outcome: string }[]>(c, "rpc/join_club", { method: "POST", body: JSON.stringify({ p_user: userId, p_invite: invite, p_person: personId }) })
      const outcome = rows[0]?.outcome
      if (outcome === "joined" || outcome === "invalid" || outcome === "already_member" || outcome === "already_in_other_club" || outcome === "seat_taken") return outcome
      throw new SupabaseError("join_club returned no outcome")
    },
    async seatHolders(clubId) {
      const rows = await rest<{ person_id: string }[]>(c, `club_members?select=person_id&club_id=${eq(clubId)}`)
      return rows.map(r => r.person_id)
    },
    async saveTestChange(clubId, fromVersion, state: DemoState, name, audit) {
      // The database function (migration 20261205000000) checks is_test and the version, copies the stored club to club_backups,
      // writes the new club and its audit row, all in one transaction. It returns the new version, or null when somebody saved first.
      const version = await rest<number | null>(c, "rpc/save_club_test_change", {
        method: "POST",
        body: JSON.stringify({ p_club: clubId, p_from: fromVersion, p_state: state, p_name: name.slice(0, 200), p_actor: audit.userId, p_person: audit.personId, p_tool: audit.tool, p_date: audit.date ?? null }),
      })
      return typeof version === "number"
    },
  }
}
