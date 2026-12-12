import { describe, expect, it, vi } from "vitest"
import type { DemoState } from "../../data/types"
import { EXPORT_ROW_LIMIT, type AdminQuery, type AdminSummary } from "./contract"
import { askQuestion, csvCell, handleAdminUsage, parseRange, personPseudonym, toCsv, userPseudonym, type AdminDb, type AdminReply } from "./admin"

const ADMIN = "11111111-1111-4111-8111-111111111111"
const MEMBER = "22222222-2222-4222-8222-222222222222"
const CLUB = "33333333-3333-4333-8333-333333333333"
const SALT = "fictional-test-salt"
// 2026-12-12 18:00 UTC is 11:00 on December 12 in Phoenix.
const NOW = Date.parse("2026-12-12T18:00:00.000Z")

const summary = { range: { from: "x", to: "y" } } as unknown as AdminSummary

function fakeDb(overrides: Partial<AdminDb> = {}): AdminDb {
  return {
    userFromToken: vi.fn(async (token: string) => token === "admin-token" ? { id: ADMIN, email: "owner@example.test" }
      : token === "member-token" ? { id: MEMBER, email: "member@example.test" } : null),
    membership: vi.fn(async () => null),
    isPlatformAdmin: vi.fn(async (id: string) => id === ADMIN),
    insertEvents: vi.fn(async () => 0),
    insertEmailEvent: vi.fn(async () => "ok" as const),
    sentEmailByProvider: vi.fn(async () => null),
    sentEmailByRef: vi.fn(async () => null),
    adminSummary: vi.fn(async () => summary),
    exportRows: vi.fn(async () => ({ rows: [], next: null })),
    purgeBefore: vi.fn(async () => 0),
    ...overrides,
  }
}

const call = (db: AdminDb, params: Record<string, string>, token: string | null = "admin-token") =>
  handleAdminUsage({ token, query: new URLSearchParams(params), now: NOW }, db, { salt: SALT })
const jsonOf = (reply: AdminReply) => { if (reply.kind !== "json") throw new Error("expected JSON"); return reply }
const csvOf = (reply: AdminReply) => { if (reply.kind !== "csv") throw new Error("expected CSV"); return reply }

describe("admin usage access", () => {
  it("asks for sign-in without a token or with an unknown token", async () => {
    const db = fakeDb()
    expect(jsonOf(await call(db, { view: "me" }, null))).toMatchObject({ status: 401, body: { reason: "signin" } })
    expect(jsonOf(await call(db, { view: "me" }, "stale"))).toMatchObject({ status: 401, body: { reason: "signin" } })
    expect(db.isPlatformAdmin).not.toHaveBeenCalled()
  })

  it("refuses every view to a signed-in non-admin and reads nothing else", async () => {
    const db = fakeDb()
    for (const params of [{ view: "me" }, { view: "summary" }, { view: "export", kind: "events" }, { view: "nonsense", from: "bad" }] as Record<string, string>[]) {
      const reply = jsonOf(await call(db, params, "member-token"))
      expect(reply.status).toBe(403)
      expect(reply.body).toEqual({ ok: false, reason: "not_admin", message: "This page is only for the Platypus admin." })
    }
    expect(db.adminSummary).not.toHaveBeenCalled()
    expect(db.exportRows).not.toHaveBeenCalled()
  })

  it("tells an admin who they are", async () => {
    expect(jsonOf(await call(fakeDb(), { view: "me" })).body).toEqual({ ok: true, admin: true, email: "owner@example.test" })
  })

  it("passes the filters to the summary", async () => {
    const db = fakeDb()
    const reply = jsonOf(await call(db, { view: "summary", from: "2026-12-01", to: "2026-12-07", test: "1", club: CLUB }))
    expect(reply.body).toEqual({ ok: true, summary })
    expect(db.adminSummary).toHaveBeenCalledWith({ from: "2026-12-01T07:00:00.000Z", to: "2026-12-08T07:00:00.000Z", includeTest: true, clubId: CLUB })
  })

  it("rejects a bad club id, an unknown view and an unknown export kind", async () => {
    const db = fakeDb()
    expect(jsonOf(await call(db, { view: "summary", club: "not-a-uuid" })).status).toBe(400)
    expect(jsonOf(await call(db, { view: "other" })).status).toBe(400)
    expect(jsonOf(await call(db, { view: "export", kind: "people" })).status).toBe(400)
    expect(jsonOf(await call(db, { view: "export" })).status).toBe(400)
  })
})

describe("date range", () => {
  const range = (params: Record<string, string>) => parseRange(new URLSearchParams(params), NOW)

  it("defaults to the last 28 Phoenix days ending today", () => {
    expect(range({})).toEqual({ ok: true, fromDay: "2026-11-15", toDay: "2026-12-12", from: "2026-11-15T07:00:00.000Z", to: "2026-12-13T07:00:00.000Z" })
  })

  it("uses the Phoenix day, not the UTC day, for today", () => {
    // 03:00 UTC on December 13 is still December 12 in Phoenix.
    const late = parseRange(new URLSearchParams(), Date.parse("2026-12-13T03:00:00.000Z"))
    expect(late).toMatchObject({ ok: true, toDay: "2026-12-12" })
  })

  it("counts 28 days back from a given end", () => {
    expect(range({ to: "2026-03-10" })).toMatchObject({ ok: true, fromDay: "2026-02-11" })
  })

  it("accepts one day and up to 400 days", () => {
    expect(range({ from: "2026-12-01", to: "2026-12-01" })).toMatchObject({ ok: true, from: "2026-12-01T07:00:00.000Z", to: "2026-12-02T07:00:00.000Z" })
    expect(range({ from: "2025-11-08", to: "2026-12-12" })).toMatchObject({ ok: true })
    expect(range({ from: "2025-11-07", to: "2026-12-12" })).toMatchObject({ ok: false })
  })

  it("refuses malformed, impossible and reversed dates", () => {
    for (const params of [{ from: "2026-2-01" }, { to: "2026-02-30" }, { from: "yesterday" }, { from: "2026-12-10", to: "2026-12-09" }] as Record<string, string>[]) {
      expect(range(params).ok).toBe(false)
    }
  })

  it("answers 400 for a bad range", async () => {
    expect(jsonOf(await call(fakeDb(), { view: "summary", from: "2026-12-10", to: "2026-12-01" })).status).toBe(400)
  })
})

describe("CSV", () => {
  it("quotes commas, quotes and line breaks", () => {
    expect(csvCell("plain")).toBe("plain")
    expect(csvCell("a,b")).toBe('"a,b"')
    expect(csvCell('say "hi"')).toBe('"say ""hi"""')
    expect(csvCell("two\nlines")).toBe('"two\nlines"')
    expect(csvCell(null)).toBe("")
    expect(csvCell(undefined)).toBe("")
    expect(csvCell(3)).toBe("3")
    expect(csvCell(false)).toBe("false")
    expect(csvCell({ a: 1 })).toBe('"{""a"":1}"')
  })

  it("neutralizes cells a spreadsheet would run as a formula", () => {
    expect(csvCell("=HYPERLINK(\"x\")")).toBe('"\'=HYPERLINK(""x"")"')
    expect(csvCell("+1")).toBe("'+1")
    expect(csvCell("-2")).toBe("'-2")
    expect(csvCell("@SUM(A1)")).toBe("'@SUM(A1)")
    expect(csvCell("\tcmd")).toBe("'\tcmd")
    expect(csvCell("\rcmd")).toBe('"\'\rcmd"')
    expect(csvCell("a=b")).toBe("a=b")
  })

  it("writes a header from every key, in first-seen order, with CRLF line ends", () => {
    expect(toCsv([{ a: 1, b: "x" }, { b: "y", c: true }])).toBe("a,b,c\r\n1,x,\r\n,y,true\r\n")
    expect(toCsv([])).toBe("")
  })
})

describe("exports", () => {
  it("pseudonymizes accounts and people, keeps club ids and drops email addresses", async () => {
    const db = fakeDb({
      exportRows: vi.fn(async () => ({ rows: [
        { id: "1", user_id: MEMBER, person_id: "p-ana", recipient_id: "p-bo", club_id: CLUB, event: "page_view", email: "member@example.test" },
      ], next: null })),
    })
    const reply = csvOf(await call(db, { view: "export", kind: "events", from: "2026-12-01", to: "2026-12-28" }))
    expect(reply.headers["content-type"]).toBe("text/csv; charset=utf-8")
    expect(reply.headers["content-disposition"]).toBe('attachment; filename="platypus-usage-events-2026-12-01_2026-12-28.csv"')
    expect(reply.headers["x-truncated"]).toBeUndefined()
    const [header, row] = reply.text.trim().split("\r\n")
    expect(header).toBe("id,user_id,person_id,recipient_id,club_id,event")
    const cells = row.split(",")
    expect(cells[1]).toBe(userPseudonym(SALT, MEMBER))
    expect(cells[2]).toBe(personPseudonym(SALT, CLUB, "p-ana"))
    expect(cells[3]).toBe(personPseudonym(SALT, CLUB, "p-bo"))
    expect(cells[4]).toBe(CLUB)
    expect(reply.text).not.toContain(MEMBER)
    expect(reply.text).not.toContain("p-ana")
    expect(reply.text).not.toContain("example.test")
  })

  it("makes pseudonyms stable, salted and scoped to the club", () => {
    const user = userPseudonym(SALT, MEMBER)
    expect(user).toMatch(/^u_[0-9a-f]{12}$/)
    expect(userPseudonym(SALT, MEMBER)).toBe(user)
    expect(userPseudonym("another-salt", MEMBER)).not.toBe(user)
    const person = personPseudonym(SALT, CLUB, "p-ana")
    expect(person).toMatch(/^p_[0-9a-f]{12}$/)
    expect(person).not.toContain("p-ana")
    expect(personPseudonym(SALT, ADMIN, "p-ana")).not.toBe(person)
  })

  it("pages through rows and marks the download truncated at the row limit", async () => {
    let served = 0
    const exportRows = vi.fn(async (_kind: string, _q: AdminQuery, _after: string | null, limit: number) => {
      const rows = Array.from({ length: limit }, (_, i) => ({ id: String(served + i) }))
      served += limit
      return { rows, next: `after-${served}` }
    })
    const reply = csvOf(await call(fakeDb({ exportRows }), { view: "export", kind: "sessions" }))
    expect(reply.headers["x-truncated"]).toBe("1")
    expect(reply.text.trim().split("\r\n")).toHaveLength(EXPORT_ROW_LIMIT + 1)
    expect(exportRows.mock.calls[0][2]).toBeNull()
    expect(exportRows.mock.calls[1][2]).toBe("after-5000")
    expect(exportRows.mock.calls.every(c => c[3] <= 5000)).toBe(true)
  })

  it("stops paging when the database says there is nothing more", async () => {
    const exportRows = vi.fn()
      .mockResolvedValueOnce({ rows: [{ id: "1" }], next: "1" })
      .mockResolvedValueOnce({ rows: [{ id: "2" }], next: null })
    const reply = csvOf(await call(fakeDb({ exportRows }), { view: "export", kind: "emails", test: "1" }))
    expect(reply.text).toBe("id\r\n1\r\n2\r\n")
    expect(exportRows).toHaveBeenCalledTimes(2)
    expect(exportRows.mock.calls[0][1]).toMatchObject({ includeTest: true, clubId: null })
  })

  it("exports one row per task from each club's current state", async () => {
    const state = {
      nodes: [
        { id: "t1", title: "=Book the room, \"big\" one", status: "done", ownerId: "p-ana", stepKey: "room", workflowSource: { templateId: "tpl-1", templateStepId: "s1", runId: "r", templateVersion: 1 },
          createdOn: "2026-12-01", assignedOn: "2026-12-02", completedOn: "2026-12-05", clubDeadline: "2026-12-06", clubDeadlineOverride: null },
        { id: "t2", title: "Order food", status: "unclaimed", ownerId: null, stepKey: null, clubDeadline: null, clubDeadlineOverride: "2026-12-20" },
      ],
    } as unknown as DemoState
    const loadClubState = vi.fn(async (id: string) => id === CLUB ? state : null)
    const clubIds = vi.fn(async () => [{ id: CLUB, name: "Fictional club", is_test: false }, { id: ADMIN, name: "Gone", is_test: true }])
    const reply = csvOf(await call(fakeDb({ loadClubState, clubIds }), { view: "export", kind: "tasks", test: "1" }))
    expect(clubIds).toHaveBeenCalledWith(true)
    const lines = reply.text.trim().split("\r\n")
    expect(lines[0]).toBe("club_id,task_id,title,status,template_id,step_key,owner,created_on,assigned_on,completed_on,club_deadline")
    expect(lines[1]).toBe(`${CLUB},t1,"'=Book the room, ""big"" one",done,tpl-1,room,${personPseudonym(SALT, CLUB, "p-ana")},2026-12-01,2026-12-02,2026-12-05,2026-12-06`)
    expect(lines[2]).toBe(`${CLUB},t2,Order food,unclaimed,,,,,,,2026-12-20`)
    expect(lines).toHaveLength(3)
    expect(reply.headers["content-disposition"]).toContain("platypus-usage-tasks-")
  })

  it("reads only the chosen club for a tasks export", async () => {
    const loadClubState = vi.fn(async () => ({ nodes: [] }) as unknown as DemoState)
    const clubIds = vi.fn(async () => [])
    const reply = csvOf(await call(fakeDb({ loadClubState, clubIds }), { view: "export", kind: "tasks", club: CLUB }))
    expect(loadClubState).toHaveBeenCalledExactlyOnceWith(CLUB)
    expect(clubIds).not.toHaveBeenCalled()
    expect(reply.text).toBe("club_id,task_id,title,status,template_id,step_key,owner,created_on,assigned_on,completed_on,club_deadline\r\n")
  })
})

describe("reported answers", () => {
  const state = {
    feedback: [
      { id: "f1", outputId: "ask:When is it: really?:Friday at noon", text: "Friday at noon. Bring the form.", reportedBy: "p-ana", on: "2026-12-10", resolved: false },
      { id: "f2", outputId: "ask:Old:Yes", text: "Yes", reportedBy: "p-ana", on: "2026-12-01", resolved: true },
    ],
    playbook: {
      questions: [{ id: "q1", text: "Who books rooms?" }],
      answers: [{ id: "a1", questionId: "q1", text: "The VP books rooms." }],
      reports: [{ id: "r1", answerId: "a1", reason: "outdated", note: "The events lead does it now.", by: "p-ben", on: "2026-12-11" }],
    },
  } as unknown as DemoState
  const clubs = [{ id: CLUB, name: "Fictional Robotics Club", is_test: true }]

  it("splits an Ask output id at the answer, even when the question has a colon", () => {
    expect(askQuestion("ask:When is it: really?:Friday at noon", "Friday at noon. Bring the form.")).toBe("When is it: really?")
    expect(askQuestion("rule:R01", "x")).toBeNull()
  })

  it("lists Ask and Playbook reports across clubs, open first and newest first, with pseudonymous reporters", async () => {
    const db = fakeDb({ loadClubState: vi.fn(async () => state), clubIds: vi.fn(async () => clubs) })
    const body = jsonOf(await call(db, { view: "reports", test: "1" })).body as { reports: Record<string, unknown>[]; truncated: boolean }
    expect(db.clubIds).toHaveBeenCalledWith(true)
    expect(body.truncated).toBe(false)
    expect(body.reports.map(r => r.id)).toEqual(["r1", "f1", "f2"])
    expect(body.reports[0]).toMatchObject({ source: "playbook", question: "Who books rooms?", answer: "The VP books rooms.", reason: "outdated", note: "The events lead does it now.", done: false, clubName: "Fictional Robotics Club" })
    expect(body.reports[1]).toMatchObject({ source: "ask", question: "When is it: really?", answer: "Friday at noon. Bring the form." })
    expect(body.reports[1].reporter).toBe(personPseudonym(SALT, CLUB, "p-ana"))
    expect(JSON.stringify(body)).not.toContain("p-ben")
  })

  it("refuses reports to a non-admin", async () => {
    const db = fakeDb({ loadClubState: vi.fn(async () => state), clubIds: vi.fn(async () => clubs) })
    expect(jsonOf(await call(db, { view: "reports" }, "member-token")).status).toBe(403)
    expect(db.loadClubState).not.toHaveBeenCalled()
  })
})
