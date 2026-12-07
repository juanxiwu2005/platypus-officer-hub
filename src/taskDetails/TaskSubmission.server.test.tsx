import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, describe, expect, it, vi } from "vitest"
import { seedDemo } from "../data/seed"
import { reducer, StoreProvider, useStore, type Action, type RemoteStore } from "../data/store"
import type { DemoState } from "../data/types"
import { drafts } from "../test/taskFileStorageMock"
import { ServerSessionContext } from "../server/session"
import type { TaskAttachment } from "./contracts"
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

  it("keeps local bytes after a failed upload and publishes only the acknowledged shared reference", async () => {
    const seeded = seedDemo(undefined, "v2")
    const node = { ...seeded.nodes.find(n => n.stepKey === "venue")!, ownerId: "jordan", ownerVersion: 1, status: "accepted" as const }
    const state = { ...seeded, demoLinkKey: "fictional-shared-file-submission", viewerId: "jordan", nodes: [node] }
    let show: (next: DemoState) => void = () => {}
    const confirm = vi.fn(async (action: Action) => { show(reducer(state, action)); return true })
    const remote: RemoteStore = {
      send: vi.fn(), confirmPlan: vi.fn(), confirm,
      attach: receive => { show = receive; return () => {} },
    }
    const uploadTaskFile = vi.fn(async (_node: string, _ownerVersion: number, file: TaskAttachment) =>
      ({ id: file.id, name: file.name, size: file.size, storage: "club" as const }))
    uploadTaskFile.mockRejectedValueOnce(new Error("Upload failed."))
    const taskFiles = { canUseTaskFiles: true, canUploadTaskFiles: true, uploadTaskFile, downloadTaskFile: vi.fn() }
    function Probe() {
      const { state: shown } = useStore()
      return <TaskSubmission node={shown.nodes[0]} actorId="jordan" />
    }
    render(<MemoryRouter><ServerSessionContext.Provider value={{ email: null, menu: null, taskFiles }}>
      <StoreProvider initial={state} remote={remote}><Probe /></StoreProvider>
    </ServerSessionContext.Provider></MemoryRouter>)
    const details = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Details" })
    await waitFor(() => expect(details.disabled).toBe(false))
    fireEvent.change(details, { target: { value: "Fictional result." } })
    fireEvent.change(screen.getByLabelText("Attach files"), { target: { files: [new File(["evidence"], "booking.txt")] } })
    fireEvent.click(screen.getByRole("button", { name: "Submit & mark done" }))
    expect((await screen.findByRole("alert")).textContent).toBe("Upload failed.")
    expect(confirm).not.toHaveBeenCalled()
    expect([...drafts.values()][0]).toMatchObject({ hasDraft: true, files: [{ name: "booking.txt", blobKey: expect.any(String) }] })
    fireEvent.click(screen.getByRole("button", { name: "Submit & mark done" }))
    expect(await screen.findByText("Marked done.")).toBeTruthy()
    expect(uploadTaskFile.mock.calls[0][2]).toEqual(uploadTaskFile.mock.calls[1][2])
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({
      input: expect.objectContaining({ attachments: [{ id: uploadTaskFile.mock.calls[0][2].id, name: "booking.txt", size: 8, storage: "club" }] }),
    }))
    await waitFor(() => expect([...drafts.values()][0]).toMatchObject({ hasDraft: false, files: [{ storage: "club" }] }))
  })
})
