import { afterEach, describe, expect, it } from "vitest"
import { act, cleanup, render } from "@testing-library/react"
import { seedDemo } from "../data/seed"
import { LOG_KEY, StoreProvider, useStore, type RemoteStore } from "../data/store"
import type { DemoState } from "../data/types"

/**
 * A09: in server mode the change log stays in memory. Nothing is written to `platypus.v1.log`, so the next person on a shared
 * browser cannot read the previous account's club activity. An older demo log already in the browser is left as it was (study
 * data, owner decision O-10). Fictional seed club.
 */
afterEach(() => { cleanup(); localStorage.clear() })

const remote = (): RemoteStore => ({
  ownPersonId: "alex",
  send: () => {},
  confirm: async () => true,
  confirmPlan: async () => true,
  attach: () => () => {},
})

let dispatchNow: ReturnType<typeof useStore>["dispatch"]
function Probe() { dispatchNow = useStore().dispatch; return null }
const club = (): DemoState => seedDemo(undefined, "v2")

/** One logged change: a lead renames a task. */
function renameTask() {
  act(() => { dispatchNow({ type: "updateNode", id: "t-sdc", patch: { title: "Check the officer list (renamed)" } }) })
}

describe("the on-device change log (A09)", () => {
  it("server mode does not write platypus.v1.log", () => {
    render(<StoreProvider initial={club()} initialLog={[]} remote={remote()}><Probe /></StoreProvider>)
    renameTask()
    expect(localStorage.getItem(LOG_KEY)).toBeNull()
  })

  it("server mode leaves an existing demo log untouched", () => {
    localStorage.setItem(LOG_KEY, "[]")
    render(<StoreProvider initial={club()} initialLog={[]} remote={remote()}><Probe /></StoreProvider>)
    renameTask()
    expect(localStorage.getItem(LOG_KEY)).toBe("[]")
  })

  it("the demo still keeps its log in the browser", () => {
    render(<StoreProvider initial={club()} initialLog={[]}><Probe /></StoreProvider>)
    renameTask()
    const stored = JSON.parse(localStorage.getItem(LOG_KEY) ?? "[]") as { type: string }[]
    expect(stored.some(entry => entry.type === "updateNode")).toBe(true)
  })
})
