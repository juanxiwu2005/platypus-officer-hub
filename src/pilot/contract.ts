export const PILOT_AREAS = ["reminders", "plan", "tasks", "team", "playbook", "handoff", "rules", "settings"] as const
export type PilotArea = typeof PILOT_AREAS[number]
export const PILOT_STUDY_VERSION = "product-pilot-1"
export const PILOT_SAMPLE_LIMIT = 30
export const PILOT_REPORT_LIMIT = 100
export const PILOT_HISTORY_DAYS = 90

export function pilotArea(pathname: string): PilotArea | null {
  if (pathname === "/") return "reminders"
  const first = pathname.split("/")[1]
  if (first === "events") return "plan"
  return PILOT_AREAS.find(area => area === first) ?? null
}

export interface PilotStatus { eligible: boolean; optedIn: boolean }
export interface PilotSample { id: string; area: PilotArea; visible: number; active: number; opened: boolean }
export type PilotReportKind = "usage" | "operations"
export interface PilotCursor { before: string; id: string }
export interface PilotRow {
  recordedAt: string
  club: string
  participant: string
  category: string
  visibleSeconds: number
  activeSeconds: number
  count: number
}
export interface PilotSummary { category: string; participants: number; visibleSeconds: number; activeSeconds: number; count: number }
export interface PilotReport { rows: PilotRow[]; summary: PilotSummary[]; next: PilotCursor | null }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const validPilotId = (value: unknown): value is string => typeof value === "string" && UUID.test(value)

export function pilotSample(value: unknown): PilotSample | null {
  if (!value || typeof value !== "object") return null
  const { id, area, visible, active, opened } = value as Record<string, unknown>
  if (!validPilotId(id) || !PILOT_AREAS.some(known => known === area)
    || typeof visible !== "number" || !Number.isInteger(visible) || visible < 1 || visible > PILOT_SAMPLE_LIMIT
    || typeof active !== "number" || !Number.isInteger(active) || active < 0 || active > visible
    || typeof opened !== "boolean") return null
  return { id, area: area as PilotArea, visible, active, opened }
}

export function pilotCursor(params: URLSearchParams): PilotCursor | null {
  const before = params.get("before"), id = params.get("id")
  return before && before.length <= 36 && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(before)
    && Number.isFinite(Date.parse(before)) && validPilotId(id) ? { before, id } : null
}

function csvCell(value: string | number): string {
  const text = String(value)
  const safe = /^[\s\u0000-\u001f]*[=+\-@]|^[\t\r\n]/.test(text) ? "'" + text : text
  return '"' + safe.replaceAll('"', '""') + '"'
}

export function pilotCsv(rows: readonly PilotRow[]): string {
  const headers = ["Recorded at (UTC)", "Club code", "Participant code", "Category", "Visible seconds", "Active seconds", "Count"]
  return [headers, ...rows.map(row => [row.recordedAt, row.club, row.participant, row.category, row.visibleSeconds, row.activeSeconds, row.count])]
    .map(row => row.map(csvCell).join(",")).join("\r\n") + "\r\n"
}
