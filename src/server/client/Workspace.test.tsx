import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { SETTINGS_DRAFTS_KEY, tabSettingsDrafts } from "../../components/settings/draftRecovery"
import { seedDemo } from "../../data/seed"
import type { ClubSnapshot } from "../contract"
import { ClubApiError, type ClubApi } from "./api"
import { serverCopy as c } from "./copy"
import { createWorkspace, Workspace } from "./Workspace"

const page = vi.hoisted(() => ({ throwChunkError: false, dispatch: null as null | ((action: import("../../data/store").Action) => void) }))
vi.mock("../../App", async () => {
  const { useStore } = await import("../../data/store")
  return { default: function App() {
    const { state, dispatch } = useStore()
    page.dispatch = dispatch
    // A lazy page whose code file did not download, once this tab's own change shows.
    if (page.throwChunkError && !state.aiEnabled) throw new TypeError("Importing a module script failed.")
    return <p>Fictional club workspace</p>
  } }
})

afterEach(() => {
  cleanup()
  window.localStorage.clear()
  window.sessionStorage.clear()
})

describe("closed server workspace", () => {
  it.each([
    { status: 403, reason: "not_member", title: c.sync.removed, action: c.account.signOut },
    { status: 401, reason: "signin", title: c.sync.signin, action: c.sync.signInAgain },
  ] as const)("removes the mounted club after receiving $status $reason", async ({ status, reason, title, action }) => {
    const state = seedDemo(undefined, "v2")
    const accountId = "fictional-account"
    const snapshot: ClubSnapshot & { accountId: string } = { accountId, clubId: "fictional", personId: state.viewerId, version: 1, state }
    tabSettingsDrafts(snapshot, () => true).stage("about-me", { name: "Before" }, { name: "Private draft" })
    const unused = async () => { throw new Error("Unexpected request") }
    const load = vi.fn<ClubApi["load"]>(async () => { throw new ClubApiError(status, reason, title) })
    const data = createWorkspace({
      load, me: unused, bootstrap: unused, actions: unused, create: unused, seats: unused, join: unused, test: unused,
    }, snapshot)
    const onSignOut = vi.fn()
    render(<Workspace {...data} email="officer@example.test" onSignOut={onSignOut} onOtherClub={vi.fn()} />)

    expect(screen.getByText("Fictional club workspace")).toBeTruthy()
    await act(() => data.sync.refresh())

    expect(screen.getAllByRole("heading", { name: title })).toHaveLength(1)
    expect(screen.queryByText("Fictional club workspace")).toBeNull()
    expect(screen.queryByTestId("server-sync")).toBeNull()
    expect(window.sessionStorage.getItem(SETTINGS_DRAFTS_KEY)).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: action }))
    expect(onSignOut).toHaveBeenCalledTimes(1)
    await data.sync.refresh()
    expect(load).toHaveBeenCalledTimes(1)
  })
})

describe("a page error inside the server workspace (F-04)", () => {
  afterEach(() => { page.throwChunkError = false; vi.restoreAllMocks() })

  it("a child that throws a chunk error while sync is busy does not stop sync and does not reload", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("offline"))
    const state = { ...seedDemo(undefined, "v2"), aiEnabled: true }
    const snapshot: ClubSnapshot = { accountId: "fictional-account", clubId: "fictional", personId: state.viewerId, version: 1, state }
    const unused = async () => { throw new Error("Unexpected request") }
    let answer: (value: Awaited<ReturnType<ClubApi["actions"]>>) => void = () => {}
    const actions = vi.fn<ClubApi["actions"]>(() => new Promise(resolve => { answer = resolve }))
    const data = createWorkspace({
      load: unused, me: unused, bootstrap: unused, actions, create: unused, seats: unused, join: unused, test: unused,
    }, snapshot)
    render(<Workspace {...data} email="officer@example.test" onSignOut={vi.fn()} onOtherClub={vi.fn()} />)
    expect(screen.getByText("Fictional club workspace")).toBeTruthy()

    page.throwChunkError = true
    act(() => page.dispatch!({ type: "setAi", enabled: false }))
    expect(data.sync.busy).toBe(true)
    const error = await screen.findByTestId("app-error")
    expect(error.textContent).toContain("Some changes are not saved yet.")
    expect(error.textContent).not.toMatch(/safe on the server/)
    // No automatic fresh load, and the club's sync is still running with its unsaved-changes guard.
    expect(window.sessionStorage.getItem("platypus.reloadedForNewVersion")).toBeNull()
    expect(actions).toHaveBeenCalledTimes(1)
    expect(data.sync.ownPersonId).toBe(state.viewerId)
    const leaving = new Event("beforeunload", { cancelable: true })
    window.dispatchEvent(leaving)
    expect(leaving.defaultPrevented).toBe(true)

    // The change still saves once the server answers.
    await act(async () => { answer({ ok: true, snapshot: { ...snapshot, version: 2, state: { ...state, aiEnabled: false } }, refused: [] }) })
    expect(data.sync.busy).toBe(false)
    expect(data.sync.status).toEqual({ kind: "saved" })
    expect(data.sync.version).toBe(2)
  })
})
