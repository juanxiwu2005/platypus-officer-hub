import { afterEach, describe, expect, it } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { seedDemo } from "../data/seed"
import { reducer, StoreProvider } from "../data/store"
import { RailProvider } from "../components/rail/RailContext"
import Tasks from "../pages/Tasks"
import { isInTaskHorizon } from "../data/myWork"
import type { DemoState } from "../data/types"

/**
 * E4: the cancel notice promises "Its open tasks are off every list". "My tasks" already left them out; "Team tasks" now does too,
 * and a cancelled or archived event gets no group in the table. Fictional seed club, Alex (president) viewing.
 */
afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear() })

function teamTasks(s: DemoState) {
  render(<MemoryRouter initialEntries={["/tasks"]}><StoreProvider initial={s}><RailProvider><Tasks /></RailProvider></StoreProvider></MemoryRouter>)
  fireEvent.change(screen.getByRole("combobox", { name: "Task scope" }), { target: { value: "team" } })
}
const groupHeader = (name: string) => screen.queryAllByRole("button").find(b => b.classList.contains("group-btn") && b.textContent?.includes(name))

describe("Team tasks (E4)", () => {
  const s = seedDemo(undefined, "v2")
  const event = s.events.find(e => s.nodes.some(n => n.eventId === e.id && !n.clubTask && n.status !== "done" && isInTaskHorizon(n, s.today)))!

  it("lists an active event's open tasks under its own group", () => {
    expect(event, "the seed has an event with open work in the horizon").toBeTruthy()
    teamTasks(s)
    expect(groupHeader(event.name)).toBeTruthy()
  })

  it("team tasks hide a cancelled event's tasks", () => {
    const cancelled = reducer(s, { type: "cancelEvent", id: event.id })
    expect(cancelled.events.find(e => e.id === event.id)?.cancelledOn).toBeTruthy()
    teamTasks(cancelled)
    expect(groupHeader(event.name)).toBeUndefined()
  })

  it("team tasks hide an archived event's tasks", () => {
    const archived = { ...s, events: s.events.map(e => e.id === event.id ? { ...e, archived: true } : e) }
    teamTasks(archived)
    expect(groupHeader(event.name)).toBeUndefined()
  })
})
