import { afterEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { seedDemo } from "../data/seed"
import { StoreProvider, useStore } from "../data/store"
import { TaskDetail } from "../components/TaskDetail"
import type { DemoState, Node } from "../data/types"
vi.mock("../taskDetails/fileStorage", async original => ({ ...await original<typeof import("../taskDetails/fileStorage")>(), ...await import("./taskFileStorageMock") }))
afterEach(() => { cleanup(); localStorage.clear() })

/** Juanxi (2026-12-12): an older club task with only the filler reason shows no "Supports our club's plan." line, and Edit starts empty. */
const FILLER = "Supports our club's plan."
let state: DemoState
function Live() { const store = useStore(); state = store.state; return <TaskDetail node={state.nodes[0]} actorId={state.viewerId} /> }

it("leaves the filler line out of Task Details and out of the edit box", () => {
  const s = seedDemo(undefined, "v2"), source = s.nodes.find(n => n.stepKey === "venue")!
  const node: Node = { ...source, eventId: null, stepKey: null, instructions: undefined, why: FILLER, status: "accepted", ownerId: "alex" }
  render(<MemoryRouter><StoreProvider initial={{ ...s, viewerId: "alex", nodes: [node] }}><Live /></StoreProvider></MemoryRouter>)
  expect(screen.getByTestId("task-detail").textContent).not.toContain(FILLER)
  fireEvent.click(screen.getByRole("button", { name: "Edit" }))
  expect((screen.getByLabelText("Task instructions") as HTMLTextAreaElement).value).toBe("")
})
