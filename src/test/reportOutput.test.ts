import { describe, expect, it } from "vitest"
import { seedDemo } from "../data/seed"
import { OPEN_REPORT_LIMIT, REPORT_ID_LIMIT, REPORT_TEXT_LIMIT, reducer } from "../data/store"
import { applyForPerson } from "../server/core"
import type { DemoState } from "../data/types"

/**
 * "This is wrong" reports (S2, reducer half): one member must not be able to grow the club record without bound. Ids and text are
 * cut to their limits, the cut id deduplicates, and one person holds at most OPEN_REPORT_LIMIT unresolved reports. Fictional seed.
 */
const report = (s: DemoState, outputId: string, text = "Example answer") => reducer(s, { type: "reportOutput", outputId, text })

describe("reportOutput", () => {
  it("caps length and count; long ids deduplicate", () => {
    const s = seedDemo()
    const long = "x".repeat(REPORT_ID_LIMIT + 500)
    const once = report(s, long, "y".repeat(REPORT_TEXT_LIMIT * 3))
    const saved = once.feedback.at(-1)!
    expect(saved.outputId).toHaveLength(REPORT_ID_LIMIT)
    expect(saved.text).toHaveLength(REPORT_TEXT_LIMIT)
    // The same long id again, and another id that only differs past the limit: both are the same report.
    expect(report(once, long)).toBe(once)
    expect(report(once, long + "z")).toBe(once)

    let full = s
    for (let i = 0; i < OPEN_REPORT_LIMIT; i++) full = report(full, `ask:${i}`)
    expect(full.feedback.filter(f => f.reportedBy === s.viewerId && !f.resolved)).toHaveLength(OPEN_REPORT_LIMIT)
    expect(report(full, "ask:one-more")).toBe(full)
    // Another person still reports, and a resolved report frees a place.
    const maya = { ...full, viewerId: "maya" }
    expect(report(maya, "ask:one-more").feedback).toHaveLength(full.feedback.length + 1)
    const resolved = reducer(full, { type: "resolveReport", id: full.feedback.find(f => f.reportedBy === s.viewerId)!.id })
    expect(report(resolved, "ask:one-more").feedback).toHaveLength(full.feedback.length + 1)
  })

  it("refuses a report that is not text", () => {
    const s = seedDemo()
    expect(reducer(s, { type: "reportOutput", outputId: 42 as unknown as string, text: "x" })).toBe(s)
    expect(reducer(s, { type: "reportOutput", outputId: "ask:1", text: { long: true } as unknown as string })).toBe(s)
  })

  it("the server applies the same limits for the signed-in member", () => {
    const s = seedDemo()
    const actions = Array.from({ length: 3 }, () => ({ type: "reportOutput" as const, outputId: "q".repeat(9000), text: "t".repeat(3000) }))
    const served = applyForPerson(s, "maya", actions)
    const added = served.state.feedback.filter(f => f.reportedBy === "maya")
    expect(added).toHaveLength(1)
    expect(added[0].outputId).toHaveLength(REPORT_ID_LIMIT)
    expect(added[0].text).toHaveLength(REPORT_TEXT_LIMIT)
  })
})
