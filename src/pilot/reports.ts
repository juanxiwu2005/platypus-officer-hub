/**
 * Reported answers on the operator page (/#/admin): every "This is wrong" report a member made on an Ask answer
 * (clubs.state.feedback) and every Playbook answer report (clubs.state.playbook.reports), across all clubs.
 * Ported from the held usage-tracking branch (e47916b1) onto the pilot analytics base. The server reads the reports with
 * the server role and returns them only to a verified account listed in pilot_admins (netlify/lib/pilotReports.mts).
 * Answer texts and member notes are the club's own saved data, which the platform owner may read to fix wrong Ask and
 * Playbook answers (owner decision, 2026-12-12). Reporters are replaced with keyed club-scoped codes.
 */

export const ANSWER_REPORT_LIMIT = 500
export const ANSWER_REPORT_TEXT_LIMIT = 1_000
export const ANSWER_REPORT_NOTE_LIMIT = 500

export type AnswerReportSource = "ask" | "playbook" | "other"
export type AnswerReportReason = "outdated" | "untrue" | "missing" | "other"

export interface AnswerReport {
  clubName: string
  isTest: boolean
  source: AnswerReportSource
  /** Unique within the reply (club code, source and the report's own id). */
  key: string
  /** The club day the member reported it. */
  on: string
  /** True once the club resolved (Ask) or reviewed (Playbook) it. */
  done: boolean
  question: string | null
  answer: string | null
  /** Playbook only. */
  reason: AnswerReportReason | null
  /** Playbook only: the member's own note, if any. */
  note: string | null
  /** A keyed, club-scoped code; null when the server has no pseudonym key. */
  reporter: string | null
}

export type AnswerReportsReply =
  | { state: "ready"; reports: AnswerReport[]; truncated: boolean }
  /** The pilot tables (pilot_admins) are not installed: the pilot analytics migration (*_pilot_usage_analytics.sql) has not been applied. */
  | { state: "not_set_up" }

/** What the server reads for one club: its name, test mark and the report-related parts of its saved state. */
export interface ReportSourceClub {
  id: string
  name: string
  is_test: boolean
  feedback: unknown
  playbook_reports: unknown
  playbook_answers: unknown
  playbook_questions: unknown
}

const REASONS: readonly AnswerReportReason[] = ["outdated", "untrue", "missing", "other"]
const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null
const list = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.map(record).filter((x): x is Record<string, unknown> => x !== null) : []
const text = (value: unknown, max: number): string | null => typeof value === "string" && value ? value.slice(0, max) : null
const id = (value: unknown): string | null => typeof value === "string" && value ? value.slice(0, 100) : null
const day = (value: unknown): string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : ""

/**
 * Split an Ask output id ("ask:<question>:<answer start>", src/components/rail/AnswerCard.tsx) into its question, using the stored
 * answer text to find where the question ends: a question may itself contain a colon.
 */
export function askQuestion(outputId: string, answer: string): string | null {
  if (!outputId.startsWith("ask:")) return null
  const rest = outputId.slice(4)
  for (let i = rest.indexOf(":"); i >= 0; i = rest.indexOf(":", i + 1)) {
    const tail = rest.slice(i + 1)
    if (tail && answer.startsWith(tail)) return rest.slice(0, i)
  }
  const last = rest.lastIndexOf(":")
  return last > 0 ? rest.slice(0, last) : rest || null
}

/** The reports of one club. `code` turns a member (person) id into a reporter code, or returns null. */
export function clubAnswerReports(club: ReportSourceClub, clubCode: string, code: (personId: string) => string | null): AnswerReport[] {
  const base = { clubName: club.name, isTest: club.is_test === true }
  const who = (value: unknown) => { const person = id(value); return person ? code(person) : null }
  const rows: AnswerReport[] = []
  for (const f of list(club.feedback)) {
    const reportId = id(f.id)
    if (!reportId) continue
    const outputId = typeof f.outputId === "string" ? f.outputId : ""
    const answer = typeof f.text === "string" ? f.text : ""
    const source: AnswerReportSource = outputId.startsWith("ask:") ? "ask" : "other"
    rows.push({ ...base, source, key: `${clubCode}/${source}/${reportId}`, on: day(f.on), done: f.resolved === true,
      question: text(askQuestion(outputId, answer), ANSWER_REPORT_TEXT_LIMIT), answer: text(answer, ANSWER_REPORT_TEXT_LIMIT),
      reason: null, note: null, reporter: who(f.reportedBy) })
  }
  const answers = list(club.playbook_answers), questions = list(club.playbook_questions)
  for (const r of list(club.playbook_reports)) {
    const reportId = id(r.id)
    if (!reportId) continue
    const answer = answers.find(a => a.id === r.answerId)
    const question = answer ? questions.find(q => q.id === answer.questionId) : undefined
    rows.push({ ...base, source: "playbook", key: `${clubCode}/playbook/${reportId}`, on: day(r.on), done: Boolean(day(r.reviewedOn)),
      question: text(question?.text, ANSWER_REPORT_TEXT_LIMIT), answer: text(answer?.text, ANSWER_REPORT_TEXT_LIMIT),
      reason: REASONS.find(reason => reason === r.reason) ?? null, note: text(r.note, ANSWER_REPORT_NOTE_LIMIT), reporter: who(r.by) })
  }
  return rows
}

/** Open reports first, then newest first; the first ANSWER_REPORT_LIMIT are returned. */
export function sortAnswerReports(reports: AnswerReport[]): { reports: AnswerReport[]; truncated: boolean } {
  const sorted = [...reports].sort((a, b) => Number(a.done) - Number(b.done) || (a.on < b.on ? 1 : a.on > b.on ? -1 : 0))
  return { reports: sorted.slice(0, ANSWER_REPORT_LIMIT), truncated: sorted.length > ANSWER_REPORT_LIMIT }
}
