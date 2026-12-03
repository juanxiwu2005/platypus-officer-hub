// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { seedDemo } from "../../data/seed"
import { StoreProvider, useStore } from "../../data/store"
import type { DemoState } from "../../data/types"
import type { ClubSnapshot } from "../contract"
import type { ClubApi } from "./api"
import { ClubSync } from "./sync"
import { TestingAsBanner, TestViewAsMenu } from "./TestViewAs"

// Test-mode member switching in server mode (docs/server-migration/PLAN.md): the pill, the "Testing as" line and "Back to me".
const CLUB = "aaaaaaaa-0000-4000-8000-000000000001"
afterEach(() => { cleanup(); window.localStorage.clear() })

function setup(testViewAs: boolean) {
  const state = seedDemo(undefined, "v2")
  const own = state.viewerId
  const snapshot: ClubSnapshot = { clubId: CLUB, version: 1, personId: own, state, ...(testViewAs ? { testViewAs: true } : {}) }
  const api: ClubApi = {
    me: async () => { throw new Error("unused") },
    load: async () => ({ ok: true, unchanged: true, version: 1 }),
    actions: async () => { throw new Error("unused") },
    create: async () => { throw new Error("unused") },
    seats: async () => { throw new Error("unused") },
    join: async () => { throw new Error("unused") },
  }
  const sync = new ClubSync(api, snapshot)
  let current!: DemoState
  const Probe = () => { current = useStore().state; return null }
  render(<StoreProvider initial={state} initialLog={[]} remote={sync}><TestViewAsMenu sync={sync} /><TestingAsBanner sync={sync} /><Probe /></StoreProvider>)
  const member = state.people.find(p => p.id !== own && state.roles.some(r => r.holderId === p.id))!
  return { sync, own, member, state: () => current }
}

describe("test-mode member switching screen", () => {
  it("shows nothing when the server does not allow it", () => {
    setup(false)
    expect(screen.queryByTestId("test-view-as-menu")).toBeNull()
    expect(screen.queryByTestId("testing-as")).toBeNull()
  })

  it("switches to a member, says so, and goes back in one click", async () => {
    const { own, member, state } = setup(true)
    await act(async () => { fireEvent.change(screen.getByTestId("test-view-as"), { target: { value: member.id } }) })
    expect(state().viewerId).toBe(member.id)
    expect(screen.getByTestId("testing-as").textContent).toContain(member.name)
    await act(async () => { fireEvent.click(screen.getByTestId("test-back-to-me")) })
    expect(state().viewerId).toBe(own)
    expect(screen.queryByTestId("testing-as")).toBeNull()
  })
})
