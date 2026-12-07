import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, describe, expect, it, vi } from "vitest"
import { seedDemo } from "../data/seed"
import { reducer, StoreProvider, useStore, type Action, type RemoteStore } from "../data/store"
import type { DemoState } from "../data/types"
import { drafts } from "../test/taskFileStorageMock"
import { TaskSubmission } from "./TaskSubmission"

vi.mock("./fileStorage", async original => ({ ...await original<typeof import("./fileStorage")>(), ...await import("../test/taskFileStorageMock") }))
afterEach(() => { cleanup(); localStorage.clear(); drafts.clear() })

describe("shared task submission", () => {
  it("waits for the server verdict and keeps a refused draft available to submit again", async () => {
    const seeded = seedDemo(undefined, "v2")
    const node = { ...seeded.nodes.find(n => n.stepKey === "venue")!, ownerId: "jordan", ownerVersion: 0, status: "accepted" as const }
    const state = { ...seeded, demoLinkKey: "fictional-shared-submission", viewerId: "jordan", nodes: [node] }
    let apply: (next: DemoState) => void = () => {}
    let answer: (accepted: boolean) => void = () => {}
    let action: Action | undefined
    const remote: RemoteStore = {
      send: vi.fn(),
      confirmPlan: vi.fn(),
      attach: receive => { apply = receive; return () => {} },
      confirm: incoming => { action = incoming; return new Promise(resolve => { answer = resolve }) },
    }
    function Probe() {
      const { state: shown } = useStore()
      return <TaskSubmission node={shown.nodes[0]} actorId="jordan" />
    }
    render(<MemoryRouter><StoreProvider initial={state} remote={remote}><Probe /></StoreProvider></MemoryRouter>)
    const details = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Details" })
    await waitFor(() => expect(details.disabled).toBe(false))
    expect(screen.queryByRole("button", { name: /Add files/ })).toBeNull()
    fireEvent.change(details, { target: { value: "Room 204 was booked." } })
    fireEvent.click(screen.getByRole("button", { name: "Submit & mark done" }))
    await waitFor(() => expect(action).toMatchObject({ type: "saveTaskWork", input: { submit: true } }))
    expect(screen.queryByText("Marked done.")).toBeNull()
    expect([...drafts.values()][0]).toMatchObject({ details: "Room 204 was booked.", hasDraft: true })

    await act(async () => answer(false))
    expect(screen.getByRole("alert").textContent).toBe("Submission not saved. Try again.")
    expect(details.value).toBe("Room 204 was booked.")
    expect([...drafts.values()][0]?.hasDraft).toBe(true)

    action = undefined
    fireEvent.click(screen.getByRole("button", { name: "Submit & mark done" }))
    await waitFor(() => expect(action).toMatchObject({ type: "saveTaskWork" }))
    await act(async () => { apply(reducer(state, action!)); answer(true) })
    expect(screen.getByText("Marked done.")).toBeTruthy()
    await waitFor(() => expect([...drafts.values()][0]).toMatchObject({ details: "Room 204 was booked.", hasDraft: false }))
    expect(remote.send).not.toHaveBeenCalled()
  })
})
