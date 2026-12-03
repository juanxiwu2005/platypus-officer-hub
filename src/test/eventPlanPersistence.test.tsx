import { act, cleanup, render } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { eventFromForm } from "../components/rail/PlanForm"
import { seedDemo } from "../data/seed"
import { StoreProvider, STORAGE_KEY, useStore } from "../data/store"
import { addDays } from "../lib/dates"

afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear() })

describe("durable event plan submission", () => {
  for (const approval of ["from Details", "from Ask"] as const) {
    it(`keeps the original snapshot and logs after a failed write ${approval}`, () => {
      let api!: ReturnType<typeof useStore>
      const Probe = () => { api = useStore(); return null }
      const initial = seedDemo(undefined, "v2")
      render(<StoreProvider initial={initial}><Probe /></StoreProvider>)
      const id = "fictional-plan-commit"
      const plan = eventFromForm(initial, { kind: "form", id, date: addDays(initial.today, 44), prefill: { name: "Fictional plan commit" } }, { templateId: "standard-event", templateVersion: 1 }, id)
      if ("error" in plan) throw new Error(plan.error)
      const draft = { type: "draftChanges", changeSet: plan.changeSet } as const
      const review = { type: "reviewChange", id, index: 0, decision: "applied", op: plan.op, human: plan.human } as const
      if (approval === "from Ask") act(() => { expect(api.tryCommitPlan([draft])).toBe(true) })

      const before = api.getState(), beforeLog = api.getLog()
      const beforeRaw = localStorage.getItem(STORAGE_KEY)
      const write = Storage.prototype.setItem
      const blocked = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
        if (key === STORAGE_KEY) throw new DOMException("Quota refused", "QuotaExceededError")
        write.call(this, key, value)
      })
      const actions = approval === "from Ask" ? [review] : [draft, review]
      act(() => { expect(api.tryCommitPlan(actions)).toBe(false) })
      expect(api.getState()).toBe(before)
      expect(api.getLog()).toBe(beforeLog)
      expect(localStorage.getItem(STORAGE_KEY)).toBe(beforeRaw)

      blocked.mockRestore()
      const observe = vi.spyOn(Storage.prototype, "setItem")
      act(() => {
        expect(api.tryCommitPlan(actions)).toBe(true)
        expect(api.tryCommitPlan(actions)).toBe(false)
      })
      const after = JSON.parse(localStorage.getItem(STORAGE_KEY)!) as typeof initial
      expect(observe.mock.calls.filter(([key]) => key === STORAGE_KEY)).toHaveLength(1)
      expect(after.events.filter(event => event.id === `${id}:0`)).toHaveLength(1)
      expect(after.nodes.filter(node => node.eventId === `${id}:0`).length).toBeGreaterThan(0)
      expect(after.changeSets.at(-1)).toMatchObject({ id, status: "applied", reviews: ["applied"] })
      expect(api.getLog().map(entry => entry.type)).toEqual(["draftChanges", "reviewChange"])
    })
  }
})
