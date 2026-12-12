import { afterEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { seedDemo } from "../data/seed"
import { StoreProvider, useStore } from "../data/store"
import { TaskDetail } from "../components/TaskDetail"
import { hasOwnDescription, TASK_FILLER_WHY } from "../taskDetails/taskNote"
import type { DemoState, Node } from "../data/types"
vi.mock("../taskDetails/fileStorage", async original => ({ ...await original<typeof import("../taskDetails/fileStorage")>(), ...await import("./taskFileStorageMock") }))
afterEach(() => { cleanup(); localStorage.clear() })

/** Juanxi (2026-12-12): a task's notes show in Details; with none, no "Supports our club's plan." line and no repeated title. */
let state: DemoState
function Live() { const store = useStore(); state = store.state; return <TaskDetail node={state.nodes[0]} actorId={state.viewerId} /> }
function show(patch: Partial<Node>) {
  const s = seedDemo(undefined, "v2"), source = s.nodes.find(n => n.stepKey === "venue")!
  const node: Node = { ...source, eventId: null, stepKey: null, instructions: undefined, why: TASK_FILLER_WHY, status: "accepted", ownerId: "alex", ...patch }
  render(<MemoryRouter><StoreProvider initial={{ ...s, viewerId: "alex", nodes: [node] }}><Live /></StoreProvider></MemoryRouter>)
}

it("knows which tasks have a line of their own", () => {
  expect(hasOwnDescription({ instructions: undefined, stepKey: null, why: TASK_FILLER_WHY })).toBe(false)
  expect(hasOwnDescription({ instructions: "  ", stepKey: null, why: "" })).toBe(false)
  expect(hasOwnDescription({ instructions: "Bring the banner.", stepKey: null, why: TASK_FILLER_WHY })).toBe(true)
  expect(hasOwnDescription({ instructions: undefined, stepKey: "venue", why: "" })).toBe(true)
  expect(hasOwnDescription({ instructions: undefined, stepKey: null, why: "Sponsors asked for it." })).toBe(true)
})

it("shows the notes under the title", () => {
  show({ instructions: "Ask for the student rate." })
  expect(screen.getByTestId("task-description").textContent).toBe("Ask for the student rate.")
  expect(screen.getByTestId("task-detail").textContent).not.toContain(TASK_FILLER_WHY)
})

it("leaves the line out without notes, and Edit starts with an empty box", () => {
  show({})
  expect(screen.queryByTestId("task-description")).toBeNull()
  expect(screen.getByTestId("task-detail").textContent).not.toContain(TASK_FILLER_WHY)
  fireEvent.click(screen.getByRole("button", { name: "Edit" }))
  expect((screen.getByLabelText("Task instructions") as HTMLTextAreaElement).value).toBe("")
})
