import { describe, expect, it } from "vitest"
import { buildBusinessMetrics, clubBilling, weekOf, type MetricClub, type MetricsInput } from "./metrics"

// Fictional data only. "Now" is Saturday, December 19, 2026, 12:00 UTC.
const NOW = Date.parse("2026-12-19T12:00:00Z")

const club = (over: Partial<MetricClub>): MetricClub => ({
  id: "c1", name: "Fictional Robotics Club", is_test: false, created_at: "2026-12-01T10:00:00Z", school_id: "s1", storage_mode: "legacy",
  setup: null, people: [], events: [], nodes: [], cheers: null, nudges: [], handoff_roles: [], playbook_answers: [], feedback: [], ...over,
})

const input = (over: Partial<MetricsInput> = {}): MetricsInput => ({
  clubs: [], members: [], audit: [], accounts: [], emails: [], schools: [{ id: "s1", name: "Fictional State University" }],
  pilot: null, demo: null, truncated: false, ...over,
})

describe("business metrics", () => {
  it("counts weeks from Monday in UTC", () => {
    expect(weekOf(NOW)).toBe("2026-12-14")
    expect(weekOf(Date.parse("2026-12-14T00:00:00Z"))).toBe("2026-12-14")
    expect(weekOf(Date.parse("2026-12-13T23:59:59Z"))).toBe("2026-12-07")
  })

  it("estimates billing dates: free for 60 days, invoice on day 60, due 30 days later, promo price before July 1, 2027", () => {
    expect(clubBilling("2026-12-01", "2026-12-19")).toEqual({ freeUntil: "2027-01-29", invoiceOn: "2027-01-30", dueOn: "2027-03-01", phase: "trial", semesterPrice: 139 })
    expect(clubBilling("2026-12-01", "2027-01-30").phase).toBe("invoice_due")
    expect(clubBilling("2026-12-01", "2027-02-15").phase).toBe("payment_due")
    expect(clubBilling("2026-12-01", "2027-03-02").phase).toBe("past_due")
    expect(clubBilling("2027-07-01", "2027-07-02").semesterPrice).toBe(149)
  })

  it("keeps test clubs out of the default scope and counts seats, activity, the funnel and feature use", () => {
    const real = club({
      setup: "2026-12-02",
      people: [{ id: "p1" }, { id: "p2" }, { id: "p3", leftOn: "2026-12-10" }, { id: "p4", incomingFor: "r1" }],
      events: [{ id: "e1", createdOn: "2026-12-05" }, { id: "e2", archived: true }],
      nodes: [
        { id: "n1", status: "done", createdOn: "2026-12-05", completedOn: "2026-12-12" },
        { id: "n2", status: "in_progress", clubDeadline: "2026-12-18", createdOn: "2026-12-05" },
        { id: "n3", status: "accepted", clubDeadline: "2026-12-30", createdOn: "2026-11-01" },
      ],
      cheers: { cheers: [{ id: "ch-1", on: "2026-12-12" }, { id: "ch-2", on: "2026-12-13", withdrawnOn: "2026-12-14" }] },
      nudges: [{ id: "u1", sentOn: "2026-12-10" }],
      handoff_roles: [{ roleId: "r1", completed: true, completedOn: "2026-12-15" }, { roleId: "r2", completed: false }],
      playbook_answers: [{ id: "a1", kind: "club", on: "2026-12-11" }, { id: "a2", kind: "rule", on: "2026-12-11" }],
    })
    const test = club({ id: "c2", name: "Fictional Test Club", is_test: true, created_at: "2026-12-10T00:00:00Z" })
    const m = buildBusinessMetrics(input({
      clubs: [real, test],
      members: [{ club_id: "c1", joined_at: "2026-12-01T10:00:00Z" }, { club_id: "c1", joined_at: "2026-12-03T10:00:00Z" }, { club_id: "c2", joined_at: "2026-12-10T00:00:00Z" }],
      audit: [
        { club_id: "c1", actor_user_id: "u1", kind: "actions_saved", created_at: "2026-12-18T09:00:00Z" },
        { club_id: "c1", actor_user_id: "u2", kind: "actions_saved", created_at: "2026-12-02T09:00:00Z" },
        { club_id: "c2", actor_user_id: "u3", kind: "actions_saved", created_at: "2026-12-18T09:00:00Z" },
      ],
      emails: [
        { club_id: "c1", kind: "reminder_digest", status: "delivered", created_at: "2026-12-17T15:00:00Z" },
        { club_id: "c1", kind: "task_assigned", status: "failed", created_at: "2026-12-17T15:00:00Z" },
      ],
      accounts: [
        { created_at: "2026-12-01T10:00:00Z", email_confirmed_at: "2026-12-01T10:05:00Z", last_sign_in_at: "2026-12-18T10:00:00Z" },
        { created_at: "2026-10-01T10:00:00Z", email_confirmed_at: null, last_sign_in_at: null },
      ],
    }), NOW)

    expect(m.real.clubs).toEqual({ total: 1, new30: 1, test: 0, bySchool: [{ name: "Fictional State University", count: 1 }] })
    expect(m.all.clubs.total).toBe(2)
    expect(m.all.clubs.test).toBe(1)
    expect(m.real.seats).toEqual({ officers: 2, joined: 2 })
    expect(m.real.active).toEqual({ clubs7: 1, clubs30: 1, members7: 1, members30: 2 })
    expect(m.all.active.members7).toBe(2)
    expect(Object.fromEntries(m.real.funnel.map(f => [f.key, f.count]))).toEqual({ created: 1, setup: 1, joined2: 1, event: 1, taskDone: 1, reminderEmail: 1 })
    const use = Object.fromEntries(m.real.engagement.map(e => [e.key, [e.last30, e.total]]))
    expect(use).toMatchObject({
      events: [1, 2], tasks: [2, 3], tasksDone: [1, 1], reminders: [1, 1], reminderEmails: [1, 1], taskEmails: [0, 0],
      cheers: [1, 1], handoversStarted: [0, 2], handoversDone: [1, 1], playbookAnswers: [1, 1],
    })
    expect(m.real.emailsFailed30).toBe(1)
    const row = m.real.rows[0]
    expect(row).toMatchObject({ name: "Fictional Robotics Club", setupDone: true, officers: 2, joined: 2, events: 1, tasksOpen: 2, tasksDone: 1, overdue: 1, active7: true, ageDays: 18 })
    expect(row.lastActive).toBe("2026-12-18T09:00:00.000Z")
    expect(m.billing).toEqual({ inTrial: 1, invoicesNext30: 0, pastInvoice: 0, pastDue: 0, estimatedInvoiced: 0, estimatedPipeline: 139 })
    expect(m.accounts).toMatchObject({ total: 2, confirmed: 1, signedIn7: 1, signedIn30: 1, new30: 1 })
    expect(m.real.weeks).toHaveLength(12)
    expect(m.real.weeks.at(-1)).toEqual({ week: "2026-12-14", newClubs: 0, activeClubs: 1, activeMembers: 1, savedBatches: 1 })
    // Week 0 of the club's start week (Nov 30) saw activity; weeks after this one are still blank.
    const cohort = m.real.cohorts.find(c => c.week === "2026-11-30")!
    expect(cohort.clubs).toBe(1)
    expect(cohort.active.slice(0, 4)).toEqual([1, 0, 1, null])
  })

  it("returns no person names, emails or task titles", () => {
    const m = buildBusinessMetrics(input({ clubs: [club({
      people: [{ id: "p1", name: "Fictional Person", email: "person@example.test", phone: "555-0100" }],
      nodes: [{ id: "n1", title: "Fictional secret task", status: "accepted" }],
      feedback: [{ id: "f1", text: "Fictional answer text", on: "2026-12-12" }],
    })] }), NOW)
    const text = JSON.stringify(m)
    for (const secret of ["Fictional Person", "person@example.test", "555-0100", "Fictional secret task", "Fictional answer text"]) expect(text).not.toContain(secret)
  })

  it("sums demo AI answers for the last 7 and 30 days and passes accounts through as unknown when they could not be read", () => {
    const days = Array.from({ length: 30 }, (_, i) => ({ day: new Date(NOW - (29 - i) * 86_400_000).toISOString().slice(0, 10), answers: 2 }))
    const m = buildBusinessMetrics(input({ accounts: null, demo: { days, visitors: 5 } }), NOW)
    expect(m.demo).toMatchObject({ last7: 14, last30: 60, visitors: 5 })
    expect(m.accounts).toBeNull()
  })
})
