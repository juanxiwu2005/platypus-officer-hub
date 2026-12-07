import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { seedDemo } from "../../data/seed"
import type { ClubSnapshot } from "../contract"
import { ClubApiError, type ClubApi } from "./api"
import { serverCopy as c } from "./copy"
import { createWorkspace, Workspace } from "./Workspace"

vi.mock("../../App", () => ({ default: () => <p>Fictional club workspace</p> }))
vi.mock("../../components/UiLogger", () => ({ UiLogger: () => null }))

afterEach(() => {
  cleanup()
  window.localStorage.clear()
})

describe("closed server workspace", () => {
  it.each([
    { status: 403, reason: "not_member", title: c.sync.removed, action: c.account.signOut },
    { status: 401, reason: "signin", title: c.sync.signin, action: c.sync.signInAgain },
  ] as const)("removes the mounted club after receiving $status $reason", async ({ status, reason, title, action }) => {
    const state = seedDemo(undefined, "v2")
    const snapshot: ClubSnapshot = { clubId: "fictional", personId: state.viewerId, version: 1, state }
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
    fireEvent.click(screen.getByRole("button", { name: action }))
    expect(onSignOut).toHaveBeenCalledTimes(1)
    await data.sync.refresh()
    expect(load).toHaveBeenCalledTimes(1)
  })
})
