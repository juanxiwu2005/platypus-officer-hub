import { afterEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { seedDemo } from "../data/seed"
import { StoreProvider, useStore } from "../data/store"
import { RailProvider } from "../components/rail/RailContext"
import NewTaskDetail, { type NewTaskCreated } from "../components/rail/NewTaskDetail"
import { can } from "../data/capabilities"
import { canLead } from "../data/changeReview"
import type { DemoState } from "../data/types"

/**
 * E5: "+ New task" in Details. The Event selector follows the right createTasks checks (events.editSteps), and a task the rules
 * refuse shows no success notice, Undo or email question. Fictional seed club.
 */
afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear() })

let store: ReturnType<typeof useStore>
function Probe() { store = useStore(); return null }
function open(s: DemoState, onCreated: NewTaskCreated = vi.fn()) {
  render(<MemoryRouter><StoreProvider initial={s}><RailProvider><Probe /><NewTaskDetail n={1} onCreated={onCreated} /></RailProvider></StoreProvider></MemoryRouter>)
  return onCreated
}
const club = (viewerId = "alex"): DemoState => ({ ...seedDemo(undefined, "v2"), viewerId })
/** The events right given to the Treasurer's role only. */
const stepsToTreasurer = (s: DemoState): DemoState => ({ ...s, org: { ...s.org, settings: { ...s.org.settings, permissions: { ...s.org.settings.permissions, "events.editSteps": ["r-fin"] } } } })

describe("New task in Details (E5)", () => {
  it("no success notice when createTasks is refused", async () => {
    const onCreated = open(club())
    fireEvent.change(screen.getByLabelText("New task name"), { target: { value: "Order name tags" } })
    fireEvent.change(screen.getByRole("combobox", { name: "Assign to" }), { target: { value: "maya" } })
    // Maya leaves the club while the form is open: a task for her is no longer allowed.
    const left = { ...store.state, people: store.state.people.map(p => p.id === "maya" ? { ...p, leftOn: store.state.today } : p) }
    act(() => { store.dispatch({ type: "replace", state: left }) })
    const count = store.state.nodes.length
    fireEvent.click(screen.getByRole("button", { name: "Add" }))
    expect((await screen.findByRole("alert")).textContent).toBe("This task could not be added.")
    expect(onCreated).not.toHaveBeenCalled()
    expect(store.state.nodes).toHaveLength(count)
  })

  it("an allowed task reports success once it is saved", async () => {
    const onCreated = open(club())
    fireEvent.change(screen.getByLabelText("New task name"), { target: { value: "Order name tags" } })
    fireEvent.click(screen.getByRole("button", { name: "Add" }))
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1))
    expect(store.state.nodes.some(n => n.title === "Order name tags")).toBe(true)
  })

  it("event link hidden without events.editSteps", () => {
    // Jordan is vice president (a lead) but the events right went to the Treasurer's role only.
    const vp = club("jordan")
    const s = stepsToTreasurer({ ...vp, roles: vp.roles.map(r => r.id === "r-events" ? { ...r, displayName: "Vice President", fn: "vice_president" as const } : r) })
    expect(canLead(s)).toBe(true)
    expect(can(s, "events.editSteps")).toBe(false)
    open(s)
    expect(screen.queryByRole("combobox", { name: "Link to an event" })).toBeNull()
  })

  it("event link shown to an officer granted events.editSteps who is not a lead", () => {
    const s = stepsToTreasurer(club("maya"))
    expect(can(s, "events.editSteps")).toBe(true)
    open(s)
    expect(screen.getByRole("combobox", { name: "Link to an event" })).toBeTruthy()
  })
})
