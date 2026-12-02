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
import { EventMenu } from "../components/EventMenu"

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
  it("list This event has one item to a line", () => {
    store.state = { ...base, events: base.events.map(e => e.id === "e-night" ? { ...e, checks: { ...e.checks, funding: true, rsvp: true, partner: true } } : e) }
    show()
    const items = [...screen.getByTestId("event-has-list").querySelectorAll("li")].map(li => li.textContent)
    expect(items.length).toBeGreaterThanOrEqual(3)
    expect(items.some(text => text?.includes(","))).toBe(items.some(text => text?.includes("co-host")))
  })
  it("Edit changes Food, and its checklist ticks follow it", () => {
    show()
    fireEvent.click(screen.getByTestId("event-edit"))
    fireEvent.change(screen.getByTestId("event-edit-food"), { target: { value: "offsite" } })
    fireEvent.click(screen.getByTestId("event-save"))
    expect(night()).toMatchObject({ food: "offsite", checks: expect.objectContaining({ food: true, externalFood: true }) })
    expect(night()?.checks?.onsiteFood).toBeFalsy()
    store.state = { ...store.state, viewerId: "maya" }
    cleanup(); show()
    fireEvent.click(screen.getByTestId("event-edit"))
    expect((screen.getByTestId("event-edit-food") as HTMLSelectElement).disabled).toBe(true)
  })
  it("opened from the event menu, Details start at Edit, the cancel question or the delete question", () => {
    render(<MemoryRouter><EventDetail eventId="e-night" action="edit" /></MemoryRouter>)
    expect(screen.getByTestId("event-edit-form")).toBeTruthy()
    cleanup()
    render(<MemoryRouter><EventDetail eventId="e-night" action="cancel" /></MemoryRouter>)
    expect(screen.getByTestId("event-cancel-confirm")).toBeTruthy()
    cleanup()
    render(<MemoryRouter><EventDetail eventId="e-night" action="delete" /></MemoryRouter>)
    fireEvent.click(screen.getByTestId("event-delete-yes"))
    expect(night()).toBeUndefined()
  })
})

describe("event menu", () => {
  const menu = (onChoose = vi.fn(), onClose = vi.fn()) => render(<EventMenu at={{ eventId: "e-night", x: 10, y: 10 }} onChoose={onChoose} onClose={onClose} />)
  it("offers Edit, Cancel, Delete and Archive; Archive waits until the event is held or cancelled", () => {
    menu()
    expect(screen.getAllByRole("menuitem").map(b => b.textContent)).toEqual(["Edit", "Cancel", "Delete", "Archive"])
    expect((screen.getByTestId("event-menu-archive") as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByTestId("event-menu-cancel") as HTMLButtonElement).disabled).toBe(false)
  })
  it("Edit, Cancel and Delete open Details at the same step as its buttons", () => {
    const onChoose = vi.fn()
    menu(onChoose)
    fireEvent.click(screen.getByTestId("event-menu-cancel"))
    expect(onChoose).toHaveBeenCalledWith("e-night")
    expect(rail.show).toHaveBeenCalledWith(expect.objectContaining({ kind: "event", eventId: "e-night", action: "cancel" }))
  })
  it("Archive on a cancelled event is done at once, and the menu follows who may change events", () => {
    store.state = { ...base, events: base.events.map(e => e.id === "e-night" ? { ...e, cancelledOn: base.today } : e) }
    menu()
    expect(screen.getByTestId("event-menu-restore")).toBeTruthy()
    fireEvent.click(screen.getByTestId("event-menu-archive"))
    expect(night()?.archived).toBe(true)
    cleanup()
    store.state = { ...base, viewerId: "maya" }
    menu()
    for (const id of ["cancel", "delete", "archive"]) expect((screen.getByTestId(`event-menu-${id}`) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByTestId("event-menu-edit") as HTMLButtonElement).disabled).toBe(false)
  })
  it("closes on Escape", () => {
    const onClose = vi.fn()
    menu(vi.fn(), onClose)
    fireEvent.keyDown(screen.getByTestId("event-menu"), { key: "Escape" })
    expect(onClose).toHaveBeenCalledWith(true)
  })
})
