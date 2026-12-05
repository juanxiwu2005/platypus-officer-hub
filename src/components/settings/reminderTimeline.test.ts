import { describe, expect, it } from "vitest"
import {
  RECOMMENDED_TIMELINE, moveTimelineTo, packRows, recommendedTimeline, setTimeline, stepTimeline, timelineChanges, timelineDates,
  timelineFromSettings, timelineLimits, timelineRules, toggleStage, workDaysBetween,
} from "./reminderTimeline"

describe("reminder timeline math (DECISIONS §7b)", () => {
  it("gives the worked example's dates for an ASU deadline of Jan 29 2027", () => {
    expect(timelineDates(RECOMMENDED_TIMELINE)).toEqual({
      start: "2027-01-21", nudge: "2027-01-23", club: "2027-01-26", check: "2027-01-28", over: "2027-01-29", recovery: "2027-01-31",
    })
  })

  it("counts the club deadline in working days, skipping the weekend", () => {
    expect(timelineDates({ ...RECOMMENDED_TIMELINE, early: 5 }).club).toBe("2027-01-22")
    expect(timelineDates({ ...RECOMMENDED_TIMELINE, early: 0 }).club).toBe("2027-01-29")
    expect(workDaysBetween("2027-01-22", "2027-01-29")).toBe(5)
  })

  it("snaps a club deadline dropped on a weekend to the Friday before", () => {
    const sat = moveTimelineTo(RECOMMENDED_TIMELINE, "club", "2027-01-23")
    expect(timelineDates(sat).club).toBe("2027-01-22")
    expect(moveTimelineTo(RECOMMENDED_TIMELINE, "club", "2027-02-03").early).toBe(0)
  })

  it("moves other handles in calendar days from the club deadline", () => {
    expect(moveTimelineTo(RECOMMENDED_TIMELINE, "start", "2027-01-19").start).toBe(7)
    expect(moveTimelineTo(RECOMMENDED_TIMELINE, "check", "2027-01-27").check).toBe(1)
  })

  it("keeps handles from crossing", () => {
    expect(timelineLimits(RECOMMENDED_TIMELINE, "nudge")).toEqual([1, 4])
    expect(timelineLimits(RECOMMENDED_TIMELINE, "start")).toEqual([4, 21])
    expect(timelineLimits(RECOMMENDED_TIMELINE, "check")).toEqual([1, 2])
    expect(timelineLimits(RECOMMENDED_TIMELINE, "over")).toEqual([3, 14])
    expect(moveTimelineTo(RECOMMENDED_TIMELINE, "nudge", "2027-01-10").nudge).toBe(4)
    expect(setTimeline(RECOMMENDED_TIMELINE, "over", 1).over).toBe(3)
    expect(setTimeline(RECOMMENDED_TIMELINE, "check", 9).check).toBe(2)
  })

  it("steps one day earlier or later with the arrow keys", () => {
    expect(stepTimeline(RECOMMENDED_TIMELINE, "start", -1).start).toBe(6)
    expect(stepTimeline(RECOMMENDED_TIMELINE, "club", 1).early).toBe(2)
    expect(stepTimeline(RECOMMENDED_TIMELINE, "over", 1).over).toBe(4)
    expect(stepTimeline(RECOMMENDED_TIMELINE, "check", 1).check).toBe(2)
  })

  it("counts changes from the recommended timeline and resets", () => {
    expect(timelineChanges(RECOMMENDED_TIMELINE)).toBe(0)
    const changed = toggleStage(setTimeline(RECOMMENDED_TIMELINE, "over", 5), "nudge")
    expect(timelineChanges(changed)).toBe(2)
    expect(RECOMMENDED_TIMELINE.on.nudge).toBe(true)
    expect(timelineChanges(recommendedTimeline())).toBe(0)
  })

  it("round-trips through the saved club rules", () => {
    const v = toggleStage(setTimeline(RECOMMENDED_TIMELINE, "start", 9), "over")
    const rules = timelineRules(v)
    expect(rules).toEqual({ clubBufferBusinessDays: 3, taskDueDays: 9, reminderTimeline: { nudgeDays: 3, checkDays: 2, overdueDays: 3, stages: { ...v.on } } })
    expect(timelineFromSettings({ clubBufferBusinessDays: 3, taskDueDays: 9, reminderTimeline: rules.reminderTimeline, maxRemindersPerTask: 3 })).toEqual(v)
  })

  it("packs overlapping labels into rows", () => {
    expect(packRows([{ a: 0, b: 3 }, { a: 2, b: 5 }, { a: 4, b: 6 }])).toEqual({ rows: [0, 1, 0], count: 2 })
    expect(packRows([])).toEqual({ rows: [], count: 1 })
  })
})
