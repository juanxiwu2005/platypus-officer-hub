/**
 * Business overview for the operator page (/#/admin, Business view; Juanxi 2026-12-19). The server
 * (netlify/lib/adminMetrics.mts) reads raw rows with the server role and this module turns them into aggregates: counts, rates,
 * weekly series and one row per club. Nothing here returns a person's name, email, phone, calendar, task title, note or any other
 * text a member wrote. Club names are shown, as on the Reported answers view.
 *
 * Billing figures are ESTIMATES from the club's start date and the public pricing rules (docs/handoff/pricing-page.md): cancel
 * free within 60 days, invoice on day 60, due 30 days after the invoice. No plan, invoice or payment is stored anywhere yet.
 */

export const METRICS_WEEKS = 12
export const COHORT_WEEKS = 8
export const FREE_DAYS = 60
export const DUE_DAYS = 30
/** One semester: $139 for a club's first semester when it starts before July 1, 2027, $149 after (public pricing page). */
export const SEMESTER_PROMO_UNTIL = "2027-07-01"
export const SEMESTER_PROMO_PRICE = 139
export const SEMESTER_PRICE = 149
export const YEAR_PRICE = 269

const DAY = 86_400_000

// ---- Raw rows the server reads -------------------------------------------------------------------------------------------

/** One club as read from `clubs`, with only the parts of its saved state that the metrics need. */
export interface MetricClub {
  id: string
  name: string
  is_test: boolean
  created_at: string
  school_id: string | null
  storage_mode?: string | null
  setup: unknown
  people: unknown
  events: unknown
  nodes: unknown
  cheers: unknown
  nudges: unknown
  handoff_roles: unknown
  playbook_answers: unknown
  feedback: unknown
}
export interface MetricMember { club_id: string; joined_at: string }
export interface MetricAudit { club_id: string | null; actor_user_id: string | null; kind: string; created_at: string }
export interface MetricAccount { created_at: string; email_confirmed_at: string | null; last_sign_in_at: string | null }
export interface MetricEmail { club_id: string; kind: string; status: string; created_at: string }
export interface MetricSchool { id: string; name: string }
export interface DemoUsage {
  /** Demo AI answers per UTC day, oldest first. */
  days: { day: string; answers: number }[]
  /** Demo visitors who used AI at least once (ever); null when the store could not be listed. */
  visitors: number | null
}

export interface MetricsInput {
  clubs: MetricClub[]
  members: MetricMember[]
  /** Audit events from the last METRICS_WEEKS weeks. */
  audit: MetricAudit[]
  /** Null when the Auth admin API could not be read. */
  accounts: MetricAccount[] | null
  emails: MetricEmail[]
  schools: MetricSchool[]
  pilot: { clubs: number; consents: number } | null
  demo: DemoUsage | null
  /** A read stopped at its row limit: the numbers are a floor. */
  truncated: boolean
}

// ---- What the page shows ---------------------------------------------------------------------------------------------------

export interface FunnelStep { key: string; label: string; count: number }
export interface Engagement { key: string; label: string; total: number; last30: number }
export interface WeekRow { week: string; newClubs: number; activeClubs: number; activeMembers: number; savedBatches: number }
export interface CohortRow { week: string; clubs: number; active: (number | null)[] }
export type BillingPhase = "trial" | "invoice_due" | "payment_due" | "past_due"
export interface ClubBilling {
  /** Last day of the free 60 days. */
  freeUntil: string
  invoiceOn: string
  dueOn: string
  phase: BillingPhase
  /** One semester price this club would pay (promo before July 1, 2027). */
  semesterPrice: number
}
export interface ClubRow {
  key: string
  name: string
  isTest: boolean
  school: string
  createdOn: string
  ageDays: number
  setupDone: boolean
  officers: number
  joined: number
  events: number
  tasksOpen: number
  tasksDone: number
  overdue: number
  /** Last audit event in the window, ISO; null when none. */
  lastActive: string | null
  active7: boolean
  billing: ClubBilling
}

export interface Scope {
  clubs: { total: number; new30: number; test: number; bySchool: { name: string; count: number }[] }
  seats: { officers: number; joined: number }
  active: { clubs7: number; clubs30: number; members7: number; members30: number }
  funnel: FunnelStep[]
  engagement: Engagement[]
  emailsFailed30: number
  weeks: WeekRow[]
  cohorts: CohortRow[]
  rows: ClubRow[]
}

export interface BillingSummary {
  inTrial: number
  /** Trial ends (invoice date) within the next 30 days. */
  invoicesNext30: number
  /** Past day 60: should have been invoiced. */
  pastInvoice: number
  /** Past day 90: payment due date passed (payment is not recorded, so this may already be paid). */
  pastDue: number
  /** Sum of One semester prices for clubs past day 60. */
  estimatedInvoiced: number
  /** Sum of One semester prices for clubs still in their free 60 days. */
  estimatedPipeline: number
}

export interface BusinessMetrics {
  generatedAt: string
  /** Real clubs only (is_test false), the default. */
  real: Scope
  /** Real and test clubs. */
  all: Scope
  billing: BillingSummary
  accounts: { total: number; confirmed: number; signedIn7: number; signedIn30: number; new30: number; weeks: { week: string; count: number }[] } | null
  demo: (DemoUsage & { last7: number; last30: number }) | null
  pilot: { clubs: number; consents: number } | null
  truncated: boolean
}

export type BusinessMetricsReply = { state: "ready"; metrics: BusinessMetrics } | { state: "not_set_up" }

// ---- Helpers -----------------------------------------------------------------------------------------------------------------

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null
const list = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.map(record).filter((x): x is Record<string, unknown> => x !== null) : []
const day = (value: unknown): string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : ""
const time = (value: string | null | undefined) => { const t = value ? Date.parse(value) : NaN; return Number.isFinite(t) ? t : null }
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const addDays = (dayText: string, days: number) => isoDay(Date.parse(`${dayText}T00:00:00Z`) + days * DAY)

/** The Monday (UTC) of the week holding `ms`, as YYYY-MM-DD. */
export function weekOf(ms: number): string {
  const d = new Date(ms)
  const back = (d.getUTCDay() + 6) % 7
  return isoDay(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - back))
}

/** Estimated billing dates and phase from the club's start day (day 0) and today. */
export function clubBilling(createdOn: string, today: string): ClubBilling {
  const freeUntil = addDays(createdOn, FREE_DAYS - 1)
  const invoiceOn = addDays(createdOn, FREE_DAYS)
  const dueOn = addDays(invoiceOn, DUE_DAYS)
  const phase: BillingPhase = today < invoiceOn ? "trial" : today === invoiceOn ? "invoice_due" : today <= dueOn ? "payment_due" : "past_due"
  return { freeUntil, invoiceOn, dueOn, phase, semesterPrice: createdOn < SEMESTER_PROMO_UNTIL ? SEMESTER_PROMO_PRICE : SEMESTER_PRICE }
}

const currentOfficers = (people: unknown) => list(people).filter(p => !p.leftOn && !p.incomingFor).length

// ---- Builder -----------------------------------------------------------------------------------------------------------------

export function buildBusinessMetrics(input: MetricsInput, now = Date.now()): BusinessMetrics {
  const today = isoDay(now)
  const cut7 = now - 7 * DAY, cut30 = now - 30 * DAY
  const cut30Day = isoDay(cut30)
  const schoolName = new Map(input.schools.map(s => [s.id, s.name]))
  const joinedBy = new Map<string, number>()
  for (const m of input.members) joinedBy.set(m.club_id, (joinedBy.get(m.club_id) ?? 0) + 1)
  const auditBy = new Map<string, MetricAudit[]>()
  for (const a of input.audit) if (a.club_id) auditBy.set(a.club_id, [...(auditBy.get(a.club_id) ?? []), a])
  const emailsBy = new Map<string, MetricEmail[]>()
  for (const e of input.emails) emailsBy.set(e.club_id, [...(emailsBy.get(e.club_id) ?? []), e])
  const sent = (e: MetricEmail) => e.status === "accepted" || e.status === "delivered"

  // Monday of each of the last METRICS_WEEKS weeks, oldest first.
  const thisWeek = Date.parse(`${weekOf(now)}T00:00:00Z`)
  const weekStarts = Array.from({ length: METRICS_WEEKS }, (_, i) => isoDay(thisWeek - (METRICS_WEEKS - 1 - i) * 7 * DAY))

  const rowOf = (club: MetricClub, index: number): ClubRow => {
    const createdOn = day(club.created_at) || today
    const nodes = list(club.nodes)
    const open = nodes.filter(n => n.status !== "done")
    const audits = auditBy.get(club.id) ?? []
    const last = audits.reduce<number | null>((max, a) => { const t = time(a.created_at); return t !== null && (max === null || t > max) ? t : max }, null)
    return {
      key: `club-${index + 1}`,
      name: club.name,
      isTest: club.is_test === true,
      school: (club.school_id && schoolName.get(club.school_id)) || "—",
      createdOn,
      ageDays: Math.max(0, Math.floor((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${createdOn}T00:00:00Z`)) / DAY)),
      setupDone: Boolean(day(club.setup)),
      officers: currentOfficers(club.people),
      joined: joinedBy.get(club.id) ?? 0,
      events: list(club.events).filter(e => !e.archived).length,
      tasksOpen: open.length,
      tasksDone: nodes.length - open.length,
      overdue: open.filter(n => { const due = day(n.clubDeadline); return due !== "" && due < today }).length,
      lastActive: last === null ? null : new Date(last).toISOString(),
      active7: last !== null && last >= cut7,
      billing: clubBilling(createdOn, today),
    }
  }

  const scope = (clubs: MetricClub[]): Scope => {
    const ids = new Set(clubs.map(c => c.id))
    const audit = input.audit.filter(a => a.club_id && ids.has(a.club_id))
    const emails = input.emails.filter(e => ids.has(e.club_id))
    const rows = clubs.map(rowOf)
    const actorsSince = (cut: number) => new Set(audit.filter(a => a.actor_user_id && (time(a.created_at) ?? 0) >= cut).map(a => a.actor_user_id)).size
    const clubsSince = (cut: number) => new Set(audit.filter(a => (time(a.created_at) ?? 0) >= cut).map(a => a.club_id)).size

    const bySchool = new Map<string, number>()
    for (const r of rows) bySchool.set(r.school, (bySchool.get(r.school) ?? 0) + 1)

    const reminderSent = (c: MetricClub) => (emailsBy.get(c.id) ?? []).some(e => e.kind === "reminder_digest" && sent(e))
    const funnel: FunnelStep[] = [
      { key: "created", label: "Club created", count: clubs.length },
      { key: "setup", label: "Setup finished", count: clubs.filter(c => Boolean(day(c.setup))).length },
      { key: "joined2", label: "2+ accounts joined", count: clubs.filter(c => (joinedBy.get(c.id) ?? 0) >= 2).length },
      { key: "event", label: "First event made", count: clubs.filter(c => list(c.events).length > 0).length },
      { key: "taskDone", label: "First task done", count: clubs.filter(c => list(c.nodes).some(n => n.status === "done")).length },
      { key: "reminderEmail", label: "Reminder email sent", count: clubs.filter(reminderSent).length },
    ]

    const count = (pick: (c: MetricClub) => Record<string, unknown>[], dayField: string | null, filter: (x: Record<string, unknown>) => boolean = () => true) => {
      let total = 0, last30 = 0
      for (const c of clubs) for (const item of pick(c)) {
        if (!filter(item)) continue
        total++
        if (dayField && day(item[dayField]) >= cut30Day) last30++
      }
      return { total, last30 }
    }
    const mail = (kind: string) => {
      const ok = emails.filter(e => e.kind === kind && sent(e))
      return { total: ok.length, last30: ok.filter(e => (time(e.created_at) ?? 0) >= cut30).length }
    }
    const handoffs = (c: MetricClub) => list(c.handoff_roles)
    const cheers = (c: MetricClub) => list(record(c.cheers)?.cheers ?? c.cheers)
    const engagement: Engagement[] = [
      { key: "events", label: "Events created", ...count(c => list(c.events), "createdOn") },
      { key: "tasks", label: "Tasks created", ...count(c => list(c.nodes), "createdOn") },
      { key: "tasksDone", label: "Tasks done", ...count(c => list(c.nodes), "completedOn", n => n.status === "done") },
      { key: "reminders", label: "In-app reminders sent", ...count(c => list(c.nudges), "sentOn") },
      { key: "reminderEmails", label: "Reminder emails sent", ...mail("reminder_digest") },
      { key: "taskEmails", label: "New-task emails sent", ...mail("task_assigned") },
      { key: "handoverInvites", label: "Handover invitations sent", ...mail("handover_invite") },
      { key: "cheers", label: "Cheers sent", ...count(cheers, "on", ch => !ch.withdrawnOn) },
      { key: "handoversStarted", label: "Handovers started", ...count(handoffs, null) },
      { key: "handoversDone", label: "Handovers finished", ...count(handoffs, "completedOn", h => h.completed === true) },
      { key: "playbookAnswers", label: "Playbook answers", ...count(c => list(c.playbook_answers), "on", a => a.kind !== "rule") },
      { key: "wrongReports", label: "\"This is wrong\" reports on Ask", ...count(c => list(c.feedback), "on") },
    ]

    const weeks: WeekRow[] = weekStarts.map(week => {
      const start = Date.parse(`${week}T00:00:00Z`), end = start + 7 * DAY
      const inWeek = audit.filter(a => { const t = time(a.created_at) ?? 0; return t >= start && t < end })
      return {
        week,
        newClubs: clubs.filter(c => { const t = time(c.created_at) ?? 0; return t >= start && t < end }).length,
        activeClubs: new Set(inWeek.map(a => a.club_id)).size,
        activeMembers: new Set(inWeek.filter(a => a.actor_user_id).map(a => a.actor_user_id)).size,
        savedBatches: inWeek.filter(a => a.kind === "actions_saved").length,
      }
    })

    const cohortWeeks = weekStarts.slice(-COHORT_WEEKS)
    const cohorts: CohortRow[] = cohortWeeks.map(week => {
      const start = Date.parse(`${week}T00:00:00Z`), end = start + 7 * DAY
      const members = clubs.filter(c => { const t = time(c.created_at) ?? 0; return t >= start && t < end })
      const active = Array.from({ length: COHORT_WEEKS }, (_, k) => {
        const from = start + k * 7 * DAY, to = from + 7 * DAY
        if (from > now) return null
        return members.filter(c => (auditBy.get(c.id) ?? []).some(a => { const t = time(a.created_at) ?? 0; return t >= from && t < to })).length
      })
      return { week, clubs: members.length, active }
    })

    return {
      clubs: {
        total: clubs.length,
        new30: clubs.filter(c => (time(c.created_at) ?? 0) >= cut30).length,
        test: clubs.filter(c => c.is_test === true).length,
        bySchool: [...bySchool].map(([name, n]) => ({ name, count: n })).sort((a, b) => b.count - a.count),
      },
      seats: { officers: rows.reduce((s, r) => s + r.officers, 0), joined: rows.reduce((s, r) => s + r.joined, 0) },
      active: { clubs7: clubsSince(cut7), clubs30: clubsSince(cut30), members7: actorsSince(cut7), members30: actorsSince(cut30) },
      funnel,
      engagement,
      emailsFailed30: emails.filter(e => e.status === "failed" && (time(e.created_at) ?? 0) >= cut30).length,
      weeks,
      cohorts,
      rows: rows.sort((a, b) => (a.createdOn < b.createdOn ? 1 : a.createdOn > b.createdOn ? -1 : 0)),
    }
  }

  const realClubs = input.clubs.filter(c => c.is_test !== true)
  const real = scope(realClubs)
  const all = scope(input.clubs)

  const billing: BillingSummary = { inTrial: 0, invoicesNext30: 0, pastInvoice: 0, pastDue: 0, estimatedInvoiced: 0, estimatedPipeline: 0 }
  const in30 = isoDay(now + 30 * DAY)
  for (const r of real.rows) {
    const b = r.billing
    if (b.phase === "trial") {
      billing.inTrial++
      billing.estimatedPipeline += b.semesterPrice
      if (b.invoiceOn <= in30) billing.invoicesNext30++
    } else {
      billing.pastInvoice++
      billing.estimatedInvoiced += b.semesterPrice
      if (b.phase === "past_due") billing.pastDue++
    }
  }

  const accounts = input.accounts && ((rows: MetricAccount[]) => {
    const counts = new Map<string, number>()
    for (const a of rows) { const t = time(a.created_at); if (t !== null) counts.set(weekOf(t), (counts.get(weekOf(t)) ?? 0) + 1) }
    return {
      total: rows.length,
      confirmed: rows.filter(a => a.email_confirmed_at).length,
      signedIn7: rows.filter(a => (time(a.last_sign_in_at) ?? 0) >= cut7).length,
      signedIn30: rows.filter(a => (time(a.last_sign_in_at) ?? 0) >= cut30).length,
      new30: rows.filter(a => (time(a.created_at) ?? 0) >= cut30).length,
      weeks: weekStarts.map(week => ({ week, count: counts.get(week) ?? 0 })),
    }
  })(input.accounts)

  const demo = input.demo && {
    ...input.demo,
    last7: input.demo.days.filter(d => d.day > isoDay(now - 7 * DAY)).reduce((s, d) => s + d.answers, 0),
    last30: input.demo.days.filter(d => d.day > cut30Day).reduce((s, d) => s + d.answers, 0),
  }

  return { generatedAt: new Date(now).toISOString(), real, all, billing, accounts, demo, pilot: input.pilot, truncated: input.truncated }
}
