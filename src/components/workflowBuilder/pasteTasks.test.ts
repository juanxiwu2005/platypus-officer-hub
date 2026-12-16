import { describe, expect, it } from "vitest"
import type { StepTemplate } from "../../data/types"
import { adoptDeadlineGroups } from "../../engine/deadlineGroups"
import { createWorkflowMilestoneGraph, taskCalendarOffset } from "../../engine/workflowMilestones"
import type { BuilderSnapshot } from "./model"
import { defaultPasteDeadline, pasteDeadlines, pastedTitles, pasteTasks } from "./pasteTasks"

const step = (key: string, dependsOn: string[] = []): StepTemplate => ({ key, title: key, fn: "programs", ownerRoleId: "r-events", phase: "prepare", estDays: 1, tier: "light", dependsOn, cond: "speaker", placement: { branchId: "speaker", order: 0 }, why: "", source: "Test", custom: true, anchor: { kind: "target", days: 7, unit: "calendar", label: "Target" } })
const legacy = (): BuilderSnapshot => {
  const steps = [step("A"), step("B", ["A"])], stepTeams = { A: "ops", B: "ops" }
  return { steps, stepTeams, milestoneGraph: createWorkflowMilestoneGraph(steps, stepTeams) }
}
const grouped = (): BuilderSnapshot => {
  const base = legacy(), adoption = adoptDeadlineGroups(base.steps, base.milestoneGraph!)
  return { ...base, steps: adoption.steps, milestoneGraph: adoption.graph }
}

describe("Paste tasks (REVIEW §4)", () => {
  it("reads one task per line and drops blank lines and list markers", () => {
    expect(pastedTitles(" - Print name tags\n\n* Buy a gift\n3. Send thanks\n•  Book a photographer \n")).toEqual(["Print name tags", "Buy a gift", "Send thanks", "Book a photographer"])
  })

  it("adds plain tasks at the chosen deadline, with no Waits for, and leaves existing tasks alone", () => {
    for (const before of [legacy(), grouped()]) {
      const deadline = pasteDeadlines(before).find(item => item.offsetDays === -30)!.value
      const result = pasteTasks(before, ["One", "Two"], "fin", deadline)
      expect(result.error).toBeNull()
      const fresh = result.snapshot.steps.filter(item => result.keys.includes(item.key))
      expect(fresh.map(item => [item.title, item.dependsOn, item.ownerRoleId, item.cond, item.placement?.branchId, result.snapshot.stepTeams[item.key]])).toEqual([["One", [], null, undefined, "main", "fin"], ["Two", [], null, undefined, "main", "fin"]])
      expect(fresh.map(item => taskCalendarOffset(result.snapshot.milestoneGraph!, item.key))).toEqual([-30, -30])
      expect(result.snapshot.steps.filter(item => !result.keys.includes(item.key))).toEqual(before.steps)
      expect(result.snapshot.stepTeams).toMatchObject(before.stepTeams)
    }
  })

  it("refuses without a team, a deadline or names, and over the limits", () => {
    const before = grouped(), deadline = pasteDeadlines(before)[0].value
    expect(pasteTasks(before, ["One"], "", deadline).error).toBe("Choose a team.")
    expect(pasteTasks(before, ["One"], "ops", "nope").error).toBe("Choose a deadline.")
    expect(pasteTasks(before, [], "ops", deadline).error).toBe("Enter at least one task name.")
    expect(pasteTasks(before, Array.from({ length: 41 }, (_, index) => `Task ${index}`), "ops", deadline).error).toBe("Paste up to 40 tasks at a time.")
    expect(pasteTasks(before, ["x".repeat(121)], "ops", deadline).error).toBe("Keep task names to 120 characters.")
  })

  it("defaults to the selected task's deadline, else the last one a week or more before the event", () => {
    const before = grouped()
    expect(pasteDeadlines(before).find(item => item.value === defaultPasteDeadline(before, null))?.offsetDays).toBe(-7)
    const offset = taskCalendarOffset(before.milestoneGraph!, "A")
    expect(pasteDeadlines(before).find(item => item.value === defaultPasteDeadline(before, "A"))?.offsetDays).toBe(offset)
  })
})
