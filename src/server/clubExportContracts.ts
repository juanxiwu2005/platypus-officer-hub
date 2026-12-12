/** Shapes and limits of a club lead's backup (src/server/clubExport.ts). Import-free, so the Supabase adapter can use it. */

export const CLUB_EXPORT_FORMAT = "platypus-club-export"
export const CLUB_EXPORT_VERSION = 1
/** Audit rows per history page: one PostgREST request (Supabase's default row cap is 1,000). */
export const CLUB_HISTORY_PAGE = 1000

/** One audit_events row, without the account id. */
export interface ClubHistoryRow { created_at: string; kind: string; person_id: string | null; detail: unknown }
export interface ClubHistoryEntry { at: string; kind: string; personId: string | null; detail: unknown }
export interface ClubExportMember { personId: string; isAdmin: boolean; joinedAt: string | null; accountEmail?: string | null }
/** What the database adds to the stored club record: when it was made, who holds which seat, and (when it can) their sign-in email. */
export interface ClubExportRecords { createdAt: string | null; members: ClubExportMember[]; accountEmails: boolean }
export interface ClubHistoryPage { ok: true; entries: ClubHistoryEntry[]; next: number | null }

export const historyEntry = (row: ClubHistoryRow): ClubHistoryEntry =>
  ({ at: row.created_at, kind: row.kind, personId: row.person_id, detail: row.detail ?? {} })

/** The next page's offset, or null after a short page. */
export const nextHistoryOffset = (offset: number, rows: number): number | null => rows >= CLUB_HISTORY_PAGE ? offset + rows : null

/** The first answer of GET /club-export: the club part of the backup with the first page of its change history. */
export interface ClubExportResponse {
  ok: true
  export: { history: { complete: boolean; entries: ClubHistoryEntry[]; next: number | null }; [key: string]: unknown }
}
/** Reads one lead's club backup for the club and seat the browser had when the export started. */
export interface ClubExportReader {
  first(): Promise<ClubExportResponse>
  page(offset: number): Promise<ClubHistoryPage>
}
