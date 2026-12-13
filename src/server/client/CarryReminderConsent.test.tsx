import { act, cleanup, render } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { seedDemo } from "../../data/seed"
import { StoreProvider, reducer, useStore, type RemoteStore } from "../../data/store"
import type { DemoState } from "../../data/types"
import { PRIVACY_POLICY_VERSION } from "./consent"
import { CarryReminderConsent } from "./Workspace"

// Policy 1.1 (2026-12-13): the workspace opens only after the account accepted the current policy, so a reminder email choice
// given under an older version is recorded again under the current one. Fictional seed club only.
const club = (consent: { policyVersion: string; acceptedOn: string } | undefined): DemoState => {
  const s = { ...seedDemo(undefined, "v2"), viewerId: "alex" }
  return { ...s, people: s.people.map(p => p.id === "alex" ? { ...p, reminderEmailConsent: consent } : p) }
}
const alex = (s: DemoState) => s.people.find(p => p.id === "alex")!

function mount(initial: DemoState, actingAs: string | null = null) {
  let current: DemoState | undefined
  let apply: (state: DemoState) => void = () => {}
  const remote: RemoteStore = {
    send: vi.fn(),
    confirmPlan: vi.fn(async () => false),
    attach: receive => { apply = receive; return () => {} },
    confirm: vi.fn<RemoteStore["confirm"]>(async action => { await Promise.resolve(); apply(reducer(initial, action)); return true }),
  }
  function Probe() { current = useStore().state; return null }
  render(<StoreProvider initial={initial} remote={remote}><Probe /><CarryReminderConsent sync={{ ownPersonId: "alex", actingAs }} /></StoreProvider>)
  return { remote, state: () => current! }
}

afterEach(cleanup)

describe("CarryReminderConsent", () => {
  it("records an older reminder email consent again under the current version, once", async () => {
    const { remote, state } = mount(club({ policyVersion: "1.0", acceptedOn: "2026-12-01" }))
    await act(async () => {})
    expect(remote.confirm).toHaveBeenCalledExactlyOnceWith({ type: "setReminderEmailConsent", allowed: true })
    expect(alex(state()).reminderEmailConsent).toEqual({ policyVersion: PRIVACY_POLICY_VERSION, acceptedOn: state().today })
  })

  it("does nothing without a consent, with a current one, or while viewing as someone else", async () => {
    for (const [initial, actingAs] of [
      [club(undefined), null],
      [club({ policyVersion: PRIVACY_POLICY_VERSION, acceptedOn: "2026-12-13" }), null],
      [club({ policyVersion: "1.0", acceptedOn: "2026-12-01" }), "maya"],
    ] as const) {
      const { remote } = mount(initial, actingAs)
      await act(async () => {})
      expect(remote.confirm).not.toHaveBeenCalled()
      cleanup()
    }
  })
})
