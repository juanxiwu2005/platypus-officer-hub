import { createHmac } from "node:crypto"
import { PILOT_REPORT_LIMIT, type PilotReport } from "../../src/pilot/contract.ts"

interface StoredRow {
  recorded_at: string
  id: string
  club_id: string
  user_id: string
  category: string
  visible: number
  active: number
  amount: number
}
interface StoredSummary { category: string; participants: number; visible: number; active: number; amount: number }
export interface StoredPilotReport { rows: StoredRow[]; summary: StoredSummary[] }

/** A keyed pseudonym (24 hex characters). Also used for reporter codes in netlify/lib/pilotReports.mts. */
export const alias = (secret: string, ...parts: string[]) =>
  createHmac("sha256", secret).update(JSON.stringify(parts)).digest("hex").slice(0, 24)

/** Codes are stable within the intended club. The only returned row ID belongs to a paging cursor. */
export function pseudonymousPilotReport(secret: string, data: StoredPilotReport): PilotReport {
  const page = data.rows.slice(0, PILOT_REPORT_LIMIT)
  const last = page.at(-1)
  return {
    rows: page.map(row => ({
      recordedAt: row.recorded_at,
      club: alias(secret, "club", row.club_id),
      participant: alias(secret, "participant", row.club_id, row.user_id),
      category: row.category, visibleSeconds: row.visible, activeSeconds: row.active, count: row.amount,
    })),
    summary: data.summary.map(row => ({
      category: row.category, participants: row.participants, visibleSeconds: row.visible, activeSeconds: row.active, count: row.amount,
    })),
    next: data.rows.length > PILOT_REPORT_LIMIT && last ? { before: last.recorded_at, id: last.id } : null,
  }
}
