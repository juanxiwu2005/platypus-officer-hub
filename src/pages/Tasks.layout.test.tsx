import { afterEach, expect, it } from "vitest"
import { cleanup, render, screen, within } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { RailProvider } from "../components/rail/RailContext"
import { StoreProvider } from "../data/store"
import { seedDemo } from "../data/seed"
import type { DemoState } from "../data/types"
import Tasks, { taskChip } from "./Tasks"

/** Juanxi (2026-12-02): Event tasks (one subgroup per event), Club tasks, Done; no Status column; groups run by due date. */
afterEach(() => { cleanup(); localStorage.clear() })
const as = (viewerId: string): DemoState => ({ ...seedDemo(undefined, "v2"), viewerId })
const show = (s: DemoState) => render(<MemoryRouter><StoreProvider initial={s}><RailProvider><Tasks /></RailProvider></StoreProvider></MemoryRouter>)

it("has no Status column and splits Event tasks from Club tasks", () => {
  show(as("jordan"))
  const table = screen.getByTestId("my-tasks")
  expect(within(table).getAllByRole("columnheader").map(h => h.textContent)).toEqual(["Task", "Due"])
  const events = within(screen.getByTestId("event-tasks"))
  expect(events.getByRole("rowheader", { name: "Event tasks" })).toBeTruthy()
  expect(events.getByRole("button", { name: /Founder Dinner/ })).toBeTruthy()
  const club = within(screen.getByTestId("club-tasks"))
  expect(club.getByRole("button", { name: /Club tasks/ })).toBeTruthy()
  expect(club.getByText("Book the finals study night room")).toBeTruthy()
  expect(events.queryByText("Book the finals study night room")).toBeNull()
})

it("orders each group by due date, not by latest start", () => {
  show(as("jordan"))
  const titles = within(screen.getByTestId("event-tasks")).getAllByTestId("task-card").map(r => r.querySelector(".task-title span:last-child")!.textContent)
  // Arrange guest parking left the two-week horizon once Jordan's stored two-day buffer stopped counting (Juanxi 2026-12-12).
  expect(titles).toEqual(["Confirm the host and staff", "Review guest requirements", "Prepare event materials"])
})

it("shows Event tasks only when the viewer has open event work", () => {
  show(as("alex"))
  expect(screen.queryByTestId("event-tasks")).toBeNull()
  expect(screen.getByTestId("club-tasks")).toBeTruthy()
})

it("marks only waiting, waiting on you, needs help and no owner with a chip", () => {
  const s = as("jordan"), node = s.nodes.find(n => n.id === "t-room")!
  const chip = (patch: Partial<typeof node>, viewerId = "jordan") => taskChip({ ...s, viewerId }, { ...node, ...patch })?.text ?? null
  expect(chip({ status: "accepted" })).toBeNull()
  expect(chip({ status: "in_progress" })).toBeNull()
  expect(chip({ status: "waiting", waitingOnPersonId: "alex" })).toBe("Waiting on Alex")
  expect(chip({ status: "waiting", waitingOnPersonId: null })).toBe("Waiting on someone")
  expect(chip({ status: "waiting", waitingOnPersonId: "alex" }, "alex")).toBe("Jordan is waiting on you")
  expect(chip({ status: "blocked" })).toBe("Needs help")
  expect(chip({ status: "unclaimed", ownerId: null })).toBe("No owner")
  expect(chip({ status: "done" })).toBeNull()
})
