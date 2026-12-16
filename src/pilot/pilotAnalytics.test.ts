import { describe, expect, it } from "vitest"
import { pseudonymousPilotReport } from "../../netlify/lib/pilotAnalytics.mts"
import { pilotArea, pilotCsv, pilotCursor, pilotSample } from "./contract"
import { usageMeter } from "./meter"

const id = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa"
const recordedAt = "2026-12-12T10:20:21.123456+00:00"

describe("product pilot analytics", () => {
  it("accepts only supported section and timing fields and never includes a URL or typed text", () => {
    expect(pilotArea("/handoff/private-role-id")).toBe("handoff")
    expect(pilotArea("/welcome/member/invitation")).toBeNull()
    expect(pilotArea("/admin")).toBeNull()
    expect(pilotArea("/events")).toBe("plan")
    const sample = { id, area: "tasks", visible: 10, active: 8, opened: true }
    expect(pilotSample({ ...sample, taskTitle: "Fictional title", rawUrl: "#/events/fictional-event" })).toEqual(sample)
    expect(pilotSample({ ...sample, active: 11 })).toBeNull()
    expect(pilotSample({ ...sample, area: "https://example.org/task" })).toBeNull()
    expect(pilotSample({ ...sample, visible: 31 })).toBeNull()
  })

  it("excludes hidden time, counts focused time near input, and closes a section on navigation", () => {
    const meter = usageMeter(0, "plan", true, true)
    meter.step(2_000)
    meter.input(2_000)
    meter.step(5_000, false, false)
    meter.step(10_000, true, false)
    meter.step(15_000, true, true)
    expect(meter.route(18_000, "tasks")).toEqual({ area: "plan", visible: 13, active: 6, opened: true })
    meter.step(20_000)
    expect(meter.take()).toEqual({ area: "tasks", visible: 2, active: 2, opened: true })
    meter.step(120_000)
    expect(meter.take()).toEqual({ area: "tasks", visible: 5, active: 0, opened: false })
  })

  it("pseudonymizes users within each club and escapes spreadsheet formulas", () => {
    const build = (club: string, user: string) => ({ id, recorded_at: recordedAt, club_id: club, user_id: user,
      category: "tasks", visible: 10, active: 7, amount: 1 })
    const sanitized = pseudonymousPilotReport("fictional".repeat(6), { rows: [
      build("first-club", "same-account"), build("first-club", "same-account"), build("second-club", "same-account"),
    ], summary: [] })
    expect(JSON.stringify(sanitized)).not.toMatch(/first-club|second-club|same-account/)
    expect(sanitized.rows[0].participant).toBe(sanitized.rows[1].participant)
    expect(sanitized.rows[0].participant).not.toBe(sanitized.rows[2].participant)
    expect(pilotCsv([{ ...sanitized.rows[0], category: '=HYPERLINK("example")' }])).toContain('"\'=HYPERLINK(""example"")"')
  })

  it("keeps the full timestamp in the paging cursor and rejects invalid cursor data", () => {
    expect(pilotCursor(new URLSearchParams({ before: recordedAt, id }))).toEqual({ before: recordedAt, id })
    expect(pilotCursor(new URLSearchParams({ before: "yesterday", id }))).toBeNull()
  })
})
