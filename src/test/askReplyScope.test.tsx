import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, expect, it, vi } from "vitest"
import { AskPanel } from "../components/rail/AskPanel"
import { RailProvider } from "../components/rail/RailContext"
import { seedDemo } from "../data/seed"
import { StoreProvider, useStore } from "../data/store"

const target = "e-night:finalcheck"
const manualTitle = "Manually corrected fictional title"
const lateTitle = "Late fictional AI title"
let store: ReturnType<typeof useStore>

function Workspace() {
  store = useStore()
  return <><button type="button" onClick={() => store.tryDispatch({ type: "updateNode", id: target, patch: { title: manualTitle } })}>Save task edit</button><AskPanel /></>
}
afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals() })

it("does not apply a delayed ordinary Ask reply over a newer edit to its target", async () => {
  let finish!: (response: Response) => void
  const answer = new Promise<Response>(resolve => { finish = resolve })
  const request = vi.fn((url: string) => url === "/api/chat" ? answer : Promise.resolve(Response.json({ ok: true })))
  vi.stubGlobal("fetch", request)
  render(<MemoryRouter><StoreProvider initial={seedDemo(undefined, "v2")}><RailProvider><Workspace /></RailProvider></StoreProvider></MemoryRouter>)
  fireEvent.change(screen.getByRole("textbox", { name: "Message Platypus" }), { target: { value: "Please give the checklist entry a different label." } })
  fireEvent.click(screen.getByRole("button", { name: /^Send$/ }))
  await waitFor(() => expect(request).toHaveBeenCalledWith("/api/chat", expect.anything()))
  fireEvent.click(screen.getByRole("button", { name: "Save task edit" }))
  expect(store.getState().nodes.find(node => node.id === target)?.title).toBe(manualTitle)
  await act(async () => finish(Response.json({ source: "ai", cards: [{ kind: "changes", ops: [{ op: "rename_task", nodeId: target, title: lateTitle }] }] })))
  // Owner decision O-5 (audit H-04): an AI rename never applies on its own. The late reply waits in the review card, which names the
  // task by its current (manual) title, and nothing changes until the person presses Apply.
  expect(await screen.findByTestId("change-set")).toBeTruthy()
  expect(screen.getByTestId("change-set").textContent).toContain(manualTitle)
  expect(store.getState().nodes.find(node => node.id === target)?.title).toBe(manualTitle)
  expect(store.getState().changeSets.some(set => set.status !== "pending" && set.ops.some(op => op.op === "rename_task" && op.title === lateTitle))).toBe(false)
})
