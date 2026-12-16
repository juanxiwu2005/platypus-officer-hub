// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { TestTools } from "../../components/chrome/TestTools"
import { ViewingAsBanner } from "../../components/chrome/ViewingAsBanner"
import { seedDemo } from "../../data/seed"
import { StoreProvider, useStore } from "../../data/store"
import type { DemoState } from "../../data/types"
import { ServerSessionContext } from "../session"
import type { ClubSnapshot, TestToolResponse } from "../contract"
import { ClubApiError, type ClubApi } from "./api"
import { ClubSync } from "./sync"

// DECISIONS.md §10 and REVIEW.md §5 in server mode: the Test pill shows only what the server allows, member switching never sends
// setViewer, and reset, start fresh and move clock (and the store's reset) go to POST /api/club/test/*.
const CLUB = "aaaaaaaa-0000-4000-8000-000000000001"
afterEach(() => { cleanup(); window.localStorage.clear() })

function setup(allow: { testViewAs?: boolean; testTools?: boolean }, answer?: (kind: string, date?: string) => Promise<TestToolResponse>, load?: ClubApi["load"]) {
  const state = seedDemo(undefined, "v2")
  const own = state.viewerId
  const snapshot: ClubSnapshot = { clubId: CLUB, version: 1, personId: own, state, ...allow }
  const tests: { kind: string; date?: string }[] = []
  const api: ClubApi = {
    bootstrap: async () => ({ ok: true, email: null, snapshot: null }),
    me: async () => { throw new Error("unused") },
    load: load ?? (async (_club, _since, actAs) => ({
      ok: true,
      snapshot: actAs ? { ...snapshot, actingAs: actAs, state: { ...state, viewerId: actAs } } : snapshot,
    })),
    actions: async () => { throw new Error("unused") },
    create: async () => { throw new Error("unused") },
    seats: async () => { throw new Error("unused") },
    join: async () => { throw new Error("unused") },
    test: async (kind, _club, date) => { tests.push({ kind, date }); return answer ? answer(kind, date) : { ok: true, snapshot: { ...snapshot, version: 2, state: { ...state, events: [] } } } },
  }
  const sync = new ClubSync(api, snapshot)
  const notices: string[] = []
  let store!: ReturnType<typeof useStore>
  const Probe = () => { store = useStore(); return null }
  render(<ServerSessionContext.Provider value={{ email: null, menu: null, test: sync }}>
    <StoreProvider initial={state} initialLog={[]} remote={sync}><TestTools onNotice={m => notices.push(m)} /><ViewingAsBanner /><Probe /></StoreProvider>
  </ServerSessionContext.Provider>)
  const member = state.people.find(p => p.id !== own && state.roles.some(r => r.holderId === p.id))!
  return { sync, own, member, tests, notices, state: (): DemoState => store.state, store: () => store }
}
const press = async (el: HTMLElement) => { await act(async () => { fireEvent.click(el) }) }

describe("Test tools in server mode", () => {
  it("shows nothing when the server allows nothing", () => {
    setup({})
    expect(screen.queryByTestId("test-tools")).toBeNull()
    expect(screen.queryByTestId("viewing-as")).toBeNull()
  })

  it("with only the legacy view-as switch, offers View as and no club changes", async () => {
    setup({ testViewAs: true })
    await press(screen.getByTestId("test-tools"))
    expect(screen.getByTestId("view-as")).toBeTruthy()
    for (const id of ["reset-demo", "fresh-club", "clock-date", "study-tasks", "bts-toggle"]) expect(screen.queryByTestId(id)).toBeNull()
  })

  it("switches to a member in one click without setViewer, says so, and goes back with Back to me", async () => {
    const { sync, own, member, state } = setup({ testViewAs: true, testTools: true })
    await press(screen.getByTestId("test-tools"))
    await press(screen.getByTestId(`view-as-${member.id}`))
    expect(sync.actingAs).toBe(member.id)
    expect(state().viewerId).toBe(member.id)
    expect(screen.getByTestId("viewing-as").textContent).toContain(`Viewing as ${member.name}`)
    // Server mode cannot hide the line: changes are saved as the member.
    expect(screen.queryByTestId("viewing-as-hide")).toBeNull()
    await press(screen.getByTestId("back-to-me"))
    expect(sync.actingAs).toBeNull()
    expect(state().viewerId).toBe(own)
    expect(screen.queryByTestId("viewing-as")).toBeNull()
  })

  it("keeps the selected seat and reports a failed switch in the dialog", async () => {
    const { sync, own, member, state } = setup({ testViewAs: true }, undefined, async () => { throw Error("offline") })
    await press(screen.getByTestId("test-tools"))
    await press(screen.getByTestId(`view-as-${member.id}`))
    expect(sync.actingAs).toBeNull()
    expect(state().viewerId).toBe(own)
    expect(screen.queryByTestId("viewing-as")).toBeNull()
    expect(screen.getByTestId("test-error").textContent).toBe("That view could not be opened. Try again.")
  })

  it("runs reset, start fresh and move clock on the server after a confirm step", async () => {
    const { tests, notices, state } = setup({ testViewAs: true, testTools: true })
    const pill = screen.getByTestId("test-tools")
    await press(pill)
    await press(screen.getByTestId("reset-demo"))
    expect(tests).toEqual([])
    expect(screen.getByRole("group", { name: "Confirm reset demo data" }).textContent).toContain("A backup is saved first.")
    await press(screen.getByTestId("reset-demo-confirm"))
    expect(tests).toEqual([{ kind: "reset", date: undefined }])
    expect(state().events).toEqual([])
    expect(notices).toEqual(["Demo data reset"])
    await press(pill)
    await press(screen.getByTestId("fresh-club"))
    await press(screen.getByTestId("fresh-club-confirm"))
    await press(pill)
    fireEvent.change(screen.getByTestId("clock-date"), { target: { value: "2026-12-20" } })
    await press(screen.getByTestId("clock-move"))
    await press(screen.getByTestId("clock-move-confirm"))
    expect(tests.map(t => t.kind)).toEqual(["reset", "fresh", "clock"])
    expect(tests[2].date).toBe("2026-12-20")
  })

  it("shows the server's refusal in the dialog and changes nothing", async () => {
    const { tests, state } = setup({ testViewAs: true, testTools: true }, async () => { throw new ClubApiError(403, "not_allowed", "Test tools are not switched on for this club.") })
    const before = state()
    await press(screen.getByTestId("test-tools"))
    await press(screen.getByTestId("fresh-club"))
    await press(screen.getByTestId("fresh-club-confirm"))
    expect(tests).toHaveLength(1)
    expect(screen.getByTestId("test-error").textContent).toBe("Test tools are not switched on for this club.")
    expect(state()).toBe(before)
  })

  it("routes the store's reset to the server's reset tool instead of doing nothing (REVIEW.md §5)", async () => {
    const { tests, store, state } = setup({ testTools: true })
    await act(async () => { store().reset() })
    expect(tests).toEqual([{ kind: "reset", date: undefined }])
    expect(state().events).toEqual([])
  })
})
