import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { seedDemo } from "../data/seed"
import { reducer, type Action } from "../data/store"
import type { DemoState } from "../data/types"

// Events design A v2 (Juanxi 2026-12-02): Details are plain text until Edit; Cancel event asks cancel only or delete.
const store = vi.hoisted(() => ({ state: undefined as unknown as DemoState }))
const rail = vi.hoisted(() => ({ closeDetail: vi.fn(), show: vi.fn() }))
const dispatch = (action: Action) => { store.state = reducer(store.state, action) }
vi.mock("../data/store", async importOriginal => ({ ...(await importOriginal<typeof import("../data/store")>()), useStore: () => ({ state: store.state, dispatch, getState: () => store.state }) }))
vi.mock("../components/rail/RailContext", () => ({ useRail: () => rail }))

import { EventDetail } from "../components/EventDetail"

const base = seedDemo(undefined, "v2")
const night = () => store.state.events.find(e => e.id === "e-night")
const show = () => render(<MemoryRouter><EventDetail eventId="e-night" /></MemoryRouter>)

beforeEach(() => { vi.clearAllMocks(); store.state = base })
afterEach(cleanup)

describe("event Details", () => {
  it("show the facts as plain text, with no field to change by accident", () => {
    show()
    expect(screen.getByTestId("event-facts").textContent).toContain("About 30")
    expect(screen.queryByRole("textbox")).toBeNull()
    expect(screen.queryByRole("spinbutton")).toBeNull()
    expect(screen.getByTestId("event-edit")).toBeTruthy()
  })
  it("turn into fields with Edit; Save changes only what changed, and Discard changes keeps the event as it was", () => {
    const { rerender } = show()
    fireEvent.click(screen.getByTestId("event-edit"))
    fireEvent.change(screen.getByTestId("event-edit-people"), { target: { value: "45" } })
    fireEvent.click(screen.getByTestId("event-discard"))
    expect(night()?.headcount).toBe(30)
    fireEvent.click(screen.getByTestId("event-edit"))
    fireEvent.change(screen.getByTestId("event-edit-people"), { target: { value: "45" } })
    fireEvent.change(screen.getByTestId("event-edit-details"), { target: { value: "Bring the banner." } })
    fireEvent.click(screen.getByTestId("event-save"))
    expect(night()).toMatchObject({ headcount: 45, details: "Bring the banner.", name: base.events.find(e => e.id === "e-night")!.name })
    rerender(<MemoryRouter><EventDetail eventId="e-night" /></MemoryRouter>)
    expect(screen.getByTestId("event-details-text").textContent).toBe("Bring the banner.")
    expect(screen.queryByTestId("event-edit-form")).toBeNull()
  })
  it("an officer who may not change events edits only the details", () => {
    store.state = { ...base, viewerId: "maya" }
    show()
    fireEvent.click(screen.getByTestId("event-edit"))
    expect((screen.getByTestId("event-edit-date") as HTMLInputElement).disabled).toBe(true)
    expect((screen.getByTestId("event-edit-details") as HTMLTextAreaElement).disabled).toBe(false)
    expect(screen.queryByTestId("event-cancel")).toBeNull()
  })
  it("Cancel event asks first: cancel only keeps the event, marked Cancelled", () => {
    const { rerender } = show()
    fireEvent.click(screen.getByTestId("event-cancel"))
    expect(screen.getByTestId("event-cancel-confirm")).toBeTruthy()
    expect(night()?.cancelledOn).toBeUndefined()
    fireEvent.click(screen.getByTestId("event-cancel-only"))
    expect(night()?.cancelledOn).toBe(base.today)
    rerender(<MemoryRouter><EventDetail eventId="e-night" /></MemoryRouter>)
    expect(screen.getByTestId("event-kind").textContent).toBe("Cancelled")
    expect(screen.getByTestId("event-restore")).toBeTruthy()
    expect(screen.getByTestId("event-archive")).toBeTruthy()
    expect(screen.getByTestId("event-delete")).toBeTruthy()
  })
  it("Delete in the same question removes the event and closes Details", () => {
    show()
    fireEvent.click(screen.getByTestId("event-cancel"))
    fireEvent.click(screen.getByTestId("event-cancel-delete"))
    expect(night()).toBeUndefined()
    expect(store.state.deletedEvent?.event.id).toBe("e-night")
    expect(rail.closeDetail).toHaveBeenCalled()
  })
})
