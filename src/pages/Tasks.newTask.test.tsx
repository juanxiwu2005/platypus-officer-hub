import { afterEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { RailProvider } from "../components/rail/RailContext"
import { Rail } from "../components/rail/Rail"
import { StoreProvider, useStore, type RemoteStore } from "../data/store"
import { seedDemo } from "../data/seed"
import type { DemoState } from "../data/types"
import Tasks from "./Tasks"

/** Juanxi (2026-12-12): "+ New task" opens its form in Details on the right, not above the task table. */
afterEach(() => { cleanup(); localStorage.clear() })
const as = (viewerId: string): DemoState => ({ ...seedDemo(undefined, "v2"), viewerId })
let live: DemoState
function Spy() { live = useStore().state; return null }
const show = (s: DemoState) => render(<MemoryRouter initialEntries={["/tasks"]}><StoreProvider initial={s}><Spy /><RailProvider><main data-testid="page"><Tasks /></main><Rail /></RailProvider></StoreProvider></MemoryRouter>)

it("opens the form in Details, adds the task and closes Details with the page notice", async () => {
  show(as("jordan"))
  const open = screen.getByTestId("new-task")
  expect(open.getAttribute("aria-expanded")).toBe("false")
  fireEvent.click(open)
  const form = await screen.findByTestId("new-task-form")
  expect(screen.getByTestId("rail").contains(form)).toBe(true)
  expect(screen.getByTestId("page").contains(form)).toBe(false)
  expect(screen.getByRole("heading", { name: "New task" })).toBeTruthy()
  expect(open.getAttribute("aria-expanded")).toBe("true")
  expect(document.activeElement).toBe(within(form).getByLabelText("New task name"))
  fireEvent.click(within(form).getByRole("button", { name: "Add" }))
  expect(within(form).getByRole("alert").textContent).toBe("Give the task a name.")
  fireEvent.change(within(form).getByLabelText("New task name"), { target: { value: "Order name tags" } })
  fireEvent.click(within(form).getByRole("button", { name: "Add" }))
  expect(screen.queryByTestId("new-task-form")).toBeNull()
  expect(screen.getByRole("status").textContent).toContain("Added to your To do.")
  expect(within(screen.getByTestId("my-tasks")).getByText("Order name tags")).toBeTruthy()
})

it("Cancel closes the form without adding anything", async () => {
  show(as("jordan"))
  fireEvent.click(screen.getByTestId("new-task"))
  const form = await screen.findByTestId("new-task-form")
  fireEvent.change(within(form).getByLabelText("New task name"), { target: { value: "Never saved" } })
  fireEvent.click(within(form).getByRole("button", { name: "Cancel" }))
  expect(screen.queryByTestId("new-task-form")).toBeNull()
  expect(screen.queryByText("Never saved")).toBeNull()
})

it("keeps optional Notes as the task's instructions, and nothing when left empty (Juanxi, 2026-12-12)", async () => {
  show(as("jordan"))
  fireEvent.click(screen.getByTestId("new-task"))
  let form = await screen.findByTestId("new-task-form")
  const notes = within(form).getByLabelText("Notes") as HTMLTextAreaElement
  expect(notes.placeholder).toMatch(/^Optional/)
  fireEvent.change(within(form).getByLabelText("New task name"), { target: { value: "Book the photographer" } })
  fireEvent.change(notes, { target: { value: "  Ask for the student rate.  " } })
  fireEvent.click(within(form).getByRole("button", { name: "Add" }))
  expect(live.nodes.find(n => n.title === "Book the photographer")?.instructions).toBe("Ask for the student rate.")
  fireEvent.click(screen.getByTestId("new-task"))
  form = await screen.findByTestId("new-task-form")
  fireEvent.change(within(form).getByLabelText("New task name"), { target: { value: "Print flyers" } })
  fireEvent.click(within(form).getByRole("button", { name: "Add" }))
  expect(live.nodes.find(n => n.title === "Print flyers")?.instructions).toBeUndefined()
})

it("on the server with email off, offers no simulated email and says none was sent (2026-12-12)", async () => {
  const remote: RemoteStore = { send: vi.fn(), confirmPlan: vi.fn(), attach: () => () => {}, confirm: vi.fn(async () => true) }
  render(<MemoryRouter initialEntries={["/tasks"]}><StoreProvider initial={as("jordan")} remote={remote}><RailProvider><main data-testid="page"><Tasks /></main><Rail /></RailProvider></StoreProvider></MemoryRouter>)
  fireEvent.click(screen.getByTestId("new-task"))
  const form = await screen.findByTestId("new-task-form")
  fireEvent.change(within(form).getByLabelText("New task name"), { target: { value: "Collect the banner" } })
  const assign = within(form).getByLabelText("Assign to") as HTMLSelectElement
  fireEvent.change(assign, { target: { value: [...assign.options].find(o => o.value !== "jordan" && o.value !== "__anyone")!.value } })
  fireEvent.click(within(form).getByRole("button", { name: "Add" }))
  expect(screen.queryByTestId("email-ask")).toBeNull()
  expect(screen.getByRole("status").textContent).toContain("No email was sent: email is off for this club.")
  expect(document.body.textContent).not.toMatch(/simulat/i)
})
