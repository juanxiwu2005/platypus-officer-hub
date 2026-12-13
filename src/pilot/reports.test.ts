import { afterEach, describe, expect, it, vi } from "vitest"
import pilotReports from "../../netlify/functions/pilot-reports.mts"
import { alias } from "../../netlify/lib/pilotAnalytics.mts"
import { handlePilotReports, REPORT_CLUB_LIMIT, type PilotReportsDb } from "../../netlify/lib/pilotReports.mts"
import { SupabaseError } from "../../netlify/lib/supabase.mts"
import { ANSWER_REPORT_LIMIT, askQuestion, clubAnswerReports, sortAnswerReports, type AnswerReport, type AnswerReportsReply, type ReportSourceClub } from "./reports"

const KEY = "fictional-pseudonym-key-".repeat(2)
const CLUB = "33333333-3333-4333-8333-333333333333"
const OTHER = "44444444-4444-4444-8444-444444444444"
const ADMIN = { id: "11111111-1111-4111-8111-111111111111", verifiedEmail: "operator@example.test" }

const robotics: ReportSourceClub = {
  id: CLUB, name: "Fictional Robotics Club", is_test: true,
  feedback: [
    { id: "f1", outputId: "ask:When is it: really?:Friday at noon", text: "Friday at noon. Bring the form.", reportedBy: "p-ana", on: "2026-12-10", resolved: false },
    { id: "f2", outputId: "ask:Old:Yes", text: "Yes", reportedBy: "p-ana", on: "2026-12-01", resolved: true },
  ],
  playbook_questions: [{ id: "q1", text: "Who books rooms?" }],
  playbook_answers: [{ id: "a1", questionId: "q1", text: "The VP books rooms." }],
  playbook_reports: [
    { id: "r1", answerId: "a1", reason: "outdated", note: "The events lead does it now.", by: "p-ben", on: "2026-12-11" },
    { id: "r2", answerId: "gone", reason: "untrue", by: "p-ben", on: "2026-12-05", reviewedOn: "2026-12-06", removedKind: "club" },
  ],
}
const chess: ReportSourceClub = {
  id: OTHER, name: "Fictional Chess Club", is_test: false, playbook_answers: null, playbook_questions: null, playbook_reports: null,
  feedback: [{ id: "f1", outputId: "ask:Dues?:Ten dollars", text: "Ten dollars.", reportedBy: "p-ana", on: "2026-12-09", resolved: false }],
}

function fakeDb(overrides: Partial<PilotReportsDb> = {}): PilotReportsDb {
  return {
    userFromToken: vi.fn(async (token: string) => token === "admin-token" ? ADMIN : token === "member-token" ? { id: "m", verifiedEmail: "m@example.test" } : null),
    isPilotAdmin: vi.fn(async (id: string) => id === ADMIN.id),
    reportClubs: vi.fn(async () => [robotics, chess]),
    ...overrides,
  }
}
const ready = (body: unknown) => {
  const reply = body as AnswerReportsReply
  if (reply.state !== "ready") throw new Error("expected ready")
  return reply
}

describe("reported answers: reading club state", () => {
  it("splits an Ask output id at the answer, even when the question has a colon", () => {
    expect(askQuestion("ask:When is it: really?:Friday at noon", "Friday at noon. Bring the form.")).toBe("When is it: really?")
    expect(askQuestion("ask:Plain?:Yes", "Something else")).toBe("Plain?")
    expect(askQuestion("rule:R01", "x")).toBeNull()
  })

  it("reads Ask and Playbook reports with question, answer, reason and note, and tolerates broken entries", () => {
    const rows = clubAnswerReports({ ...robotics, feedback: [...robotics.feedback as object[], null, { outputId: "ask:x:y" }, "bad"] }, "club-1", p => `code-${p}`)
    expect(rows.map(r => r.key)).toEqual(["club-1/ask/f1", "club-1/ask/f2", "club-1/playbook/r1", "club-1/playbook/r2"])
    expect(rows[0]).toMatchObject({ source: "ask", question: "When is it: really?", answer: "Friday at noon. Bring the form.", done: false, reporter: "code-p-ana" })
    expect(rows[2]).toMatchObject({ source: "playbook", question: "Who books rooms?", answer: "The VP books rooms.", reason: "outdated", note: "The events lead does it now.", done: false })
    expect(rows[3]).toMatchObject({ question: null, answer: null, reason: "untrue", done: true })
    expect(clubAnswerReports({ ...chess, feedback: "not a list" }, "c", () => null)).toEqual([])
  })

  it("puts open reports first, newest first, and caps the list", () => {
    const row = (on: string, done: boolean): AnswerReport => ({ clubName: "x", isTest: false, source: "ask", key: on + done, on, done,
      question: null, answer: null, reason: null, note: null, reporter: null })
    expect(sortAnswerReports([row("2026-12-01", false), row("2026-12-12", true), row("2026-12-05", false)]).reports.map(r => r.key))
      .toEqual(["2026-12-05false", "2026-12-01false", "2026-12-12true"])
    const many = sortAnswerReports(Array.from({ length: ANSWER_REPORT_LIMIT + 1 }, () => row("2026-12-01", false)))
    expect(many.reports).toHaveLength(ANSWER_REPORT_LIMIT)
    expect(many.truncated).toBe(true)
  })
})

describe("reported answers: server", () => {
  it("lists reports across clubs for a pilot admin, with keyed reporter codes and no raw ids", async () => {
    const db = fakeDb()
    const reply = await handlePilotReports("admin-token", db, KEY)
    expect(reply.status).toBe(200)
    const body = ready(reply.body)
    expect(body.truncated).toBe(false)
    expect(body.reports.map(r => `${r.clubName}:${r.key.split("/").slice(1).join("/")}`)).toEqual([
      "Fictional Robotics Club:playbook/r1", "Fictional Robotics Club:ask/f1", "Fictional Chess Club:ask/f1",
      "Fictional Robotics Club:playbook/r2", "Fictional Robotics Club:ask/f2",
    ])
    const ana = body.reports.find(r => r.clubName === "Fictional Robotics Club" && r.source === "ask")!.reporter
    expect(ana).toBe(alias(KEY, "reporter", CLUB, "p-ana"))
    // The same person id in another club gets another code.
    expect(body.reports.find(r => r.clubName === "Fictional Chess Club")!.reporter).not.toBe(ana)
    expect(JSON.stringify(body)).not.toMatch(/p-ana|p-ben|33333333|44444444/)
    expect(db.reportClubs).toHaveBeenCalledWith(REPORT_CLUB_LIMIT)
  })

  it("leaves the reporter out when the server has no pseudonym key", async () => {
    const body = ready((await handlePilotReports("admin-token", fakeDb(), null)).body)
    expect(body.reports.every(r => r.reporter === null)).toBe(true)
    expect(JSON.stringify(body)).not.toMatch(/p-ana|p-ben|33333333|44444444/)
    expect(ready((await handlePilotReports("admin-token", fakeDb(), "too-short")).body).reports[0].reporter).toBeNull()
  })

  it("refuses anyone who is not a verified pilot admin before reading any club", async () => {
    for (const [token, status] of [["member-token", 403], ["unknown-token", 401]] as const) {
      const db = fakeDb()
      expect((await handlePilotReports(token, db, KEY)).status).toBe(status)
      expect(db.reportClubs).not.toHaveBeenCalled()
    }
    const unverified = fakeDb({ userFromToken: vi.fn(async () => ({ ...ADMIN, verifiedEmail: null })) })
    expect((await handlePilotReports("admin-token", unverified, KEY)).status).toBe(403)
    expect(unverified.reportClubs).not.toHaveBeenCalled()
  })

  it("reports a clear not-set-up state when the pilot migration is missing, and rethrows other failures", async () => {
    for (const code of ["PGRST205", "42P01"]) {
      const db = fakeDb({ isPilotAdmin: vi.fn(async () => { throw new SupabaseError("Supabase REST 404", code) }) })
      expect(await handlePilotReports("admin-token", db, KEY)).toEqual({ status: 200, body: { state: "not_set_up" } })
      expect(db.reportClubs).not.toHaveBeenCalled()
    }
    const noColumn = fakeDb({ reportClubs: vi.fn(async () => { throw new SupabaseError("Supabase REST 400", "42703") }) })
    expect((await handlePilotReports("admin-token", noColumn, KEY)).body).toEqual({ state: "not_set_up" })
    const down = fakeDb({ isPilotAdmin: vi.fn(async () => { throw new SupabaseError("Supabase REST 500") }) })
    await expect(handlePilotReports("admin-token", down, KEY)).rejects.toThrow("Supabase REST 500")
  })

  it("marks the list as truncated when the club scan reaches its limit", async () => {
    const db = fakeDb({ reportClubs: vi.fn(async () => Array.from({ length: REPORT_CLUB_LIMIT }, (_, i) => ({ ...chess, id: `club-${i}` }))) })
    expect(ready((await handlePilotReports("admin-token", db, KEY)).body).truncated).toBe(true)
  })
})

describe("reported answers: endpoint", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })
  const get = (auth = "Bearer admin-token") => new Request("https://platypus.example.test/api/pilot-reports", { headers: { authorization: auth } })

  it("is unavailable without server storage and refuses other methods", async () => {
    vi.stubEnv("SUPABASE_URL", "")
    expect((await pilotReports(get())).status).toBe(404)
    expect((await pilotReports(new Request("https://platypus.example.test/api/pilot-reports", { method: "POST" }))).status).toBe(405)
  })

  it("works with pilot collection switched off and says when the pilot tables are missing", async () => {
    vi.stubEnv("SUPABASE_URL", "https://fictional-project.supabase.co")
    vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_fictional")
    vi.stubEnv("PLATYPUS_PILOT_ANALYTICS", "off")
    const fetcher = vi.fn(async (url: string) => url.includes("/auth/v1/user")
      ? Response.json({ id: ADMIN.id, email: ADMIN.verifiedEmail, email_confirmed_at: "2026-12-01T00:00:00Z" })
      : Response.json({ code: "PGRST205", message: "Fictional missing table" }, { status: 404 }))
    vi.stubGlobal("fetch", fetcher)
    const res = await pilotReports(get())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ state: "not_set_up" })
    expect(String(fetcher.mock.calls[1][0])).toContain("/rest/v1/pilot_admins?select=user_id&user_id=eq.")
    expect((await pilotReports(get(""))).status).toBe(401)
  })
})
