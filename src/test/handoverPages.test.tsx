import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { StoreProvider, reducer } from "../data/store"
import { RailProvider } from "../components/rail/RailContext"
import { seedDemo } from "../data/seed"
import { CHAPTERS, REQUIRED_READING } from "../data/learning/content"
import { REQUIRED_CARD } from "../data/learning/progress"
import type { DemoState } from "../data/types"
import type { HandoffAction } from "../data/handoff"
import Handoff from "../pages/Handoff"
import HandoverRolePage, { tasksThatMove } from "../pages/handover/RolePage"

/** The five-step board and role page (W3, docs/feedback-fix/HANDOFF_FIVE_STEP_CONTRACT.md §5). */
const act = (s: DemoState, action: HandoffAction) => reducer(s, { type: "handoffAction", action })
const as = (s: DemoState, viewerId: string): DemoState => ({ ...s, viewerId })
/** The v2 demo (a season with every role in it), seen by the president. */
const fresh = (): DemoState => as(seedDemo(undefined, "v2"), "alex")
const named = (s = fresh()) => act(s, { kind: "setIncoming", roleId: "r-fin", successor: { kind: "new", name: "Taylor Example" } })
const incomingOf = (s: DemoState) => s.handoffRoles.find(r => r.roleId === "r-fin")!.incomingId!
const required = CHAPTERS.flatMap(c => c.cards.map(card => card.id)).filter(id => REQUIRED_CARD.test(id))
const learned = (s: DemoState, who: string, read = 6, cards = required.length): DemoState =>
  ({ ...s, learning: { ...(s.learning ?? {}), [who]: { read: REQUIRED_READING.slice(0, read).map(r => r.id), known: required.slice(0, cards) } } })
const patch = (s: DemoState, roleId: string, p: object): DemoState => ({ ...s, handoffRoles: s.handoffRoles.map(h => h.roleId === roleId ? { ...h, ...p } : h) })
/** Named, read, flipped and met: only the handover is left. */
const ready = () => { const s = named(); const who = incomingOf(s); return patch(learned(s, who), "r-fin", { meeting: { presidentOn: "2026-10-31", incomingOn: "2026-10-31" } }) }

const board = (initial: DemoState) => render(<MemoryRouter initialEntries={["/handoff"]}><StoreProvider initial={initial}><RailProvider><main>
  <Routes><Route path="/handoff" element={<Handoff />} /><Route path="/handoff/:roleId" element={<p data-testid="role-route">role page</p>} /></Routes>
</main></RailProvider></StoreProvider></MemoryRouter>)
const rolePage = (initial: DemoState, roleId = "r-fin") => render(<MemoryRouter initialEntries={[`/handoff/${roleId}`]}><StoreProvider initial={initial}><RailProvider><main><HandoverRolePage roleId={roleId} /></main></RailProvider></StoreProvider></MemoryRouter>)
const stateOf = (id: string) => screen.getByTestId(`step-state-${id}`).textContent
const bodies = () => document.querySelectorAll(".hand-step-body")

describe("Handoff board (five steps)", () => {
  beforeEach(() => localStorage.clear())
  afterEach(cleanup)

  it("one row per role with avatars, a five-part bar, one line and the lead's single action; the labels appear once", () => {
    board(fresh())
    const list = screen.getByRole("list", { name: "Role handovers" })
    const rows = within(list).getAllByRole("listitem")
    expect(rows).toHaveLength(5)
    expect(screen.getAllByTestId("hand-labels")).toHaveLength(1)
    expect(screen.getByTestId("hand-labels").textContent).toBe("NameReadCardsMeetHand over")
    for (const row of rows) {
      expect(row.querySelectorAll(".hand-bar > i")).toHaveLength(5)
      expect(row.querySelectorAll(".avatar")).toHaveLength(2)
      expect(within(row).getByTestId("handoff-next").textContent).toBe("You: name the next officer")
      // Exactly one action, and it opens the role page.
      const actions = row.querySelectorAll(".hand-act .btn")
      expect(actions).toHaveLength(1)
      expect(actions[0].textContent).toBe("Name…")
      expect(actions[0].getAttribute("href")).toMatch(/^\/handoff\/r-/)
    }
    // No risk mark, no ring, no step dots, no pill that could overflow.
    const root = screen.getByTestId("role-handbooks")
    expect(root.querySelectorAll(".risk, .ring, .step-dots, .pill")).toHaveLength(0)
    expect(screen.queryByRole("img", { name: /of 6 steps/ })).toBeNull()
  })

  it("rows that need the viewer come first; a named role shows who acts next and no action", () => {
    board(named())
    const rows = within(screen.getByRole("list", { name: "Role handovers" })).getAllByRole("listitem")
    const last = rows[rows.length - 1]
    expect(last.getAttribute("data-testid")).toBe("hand-row-r-fin")
    expect(within(last).getByTestId("handoff-next").textContent).toBe("Taylor: 0 of 6 read")
    expect(last.querySelectorAll(".hand-act .btn")).toHaveLength(0)
    expect(last.querySelectorAll('.hand-bar > i[data-part="done"]')).toHaveLength(1)
    expect(last.querySelectorAll('.hand-bar > i[data-part="current"]')).toHaveLength(1)
  })

  it("the lead's action follows the open step: We talked, then Confirm the handover", () => {
    const s = named(), who = incomingOf(s)
    const { unmount } = board(learned(s, who))
    expect(within(screen.getByTestId("hand-row-r-fin")).getByRole("button").textContent).toBe("We talked")
    unmount()
    board(ready())
    expect(within(screen.getByTestId("hand-row-r-fin")).getByRole("button").textContent).toBe("Confirm the handover")
  })

  it("the outgoing officer sees their row with one status line and the Playbook tip link", () => {
    board(as(named(), "maya"))
    const rows = within(screen.getByRole("list", { name: "Role handovers" })).getAllByRole("listitem")
    expect(rows).toHaveLength(1)
    expect(within(rows[0]).getByTestId("handoff-next").textContent).toBe("Taylor is on step 2 of 5.")
    expect(within(rows[0]).getByRole("link", { name: "Leave tips in Playbook" }).getAttribute("href")).toBe("/playbook")
  })

  it("a next officer who is not a lead goes straight to their own role page", () => {
    const s = named()
    board(as(s, incomingOf(s)))
    expect(screen.getByTestId("role-route")).toBeTruthy()
  })
})

describe("Handover role page", () => {
  beforeEach(() => localStorage.clear())
  afterEach(cleanup)

  it("president, before naming: step 1 is theirs and open, the rest locked; the name field starts empty", () => {
    rolePage(fresh())
    expect(screen.getByRole("heading", { level: 1, name: "Treasurer handover" })).toBeTruthy()
    expect(screen.getByTestId("handoff-who").textContent).toContain("Maya Chen")
    expect(screen.getAllByRole("list", { name: "Five steps" })).toHaveLength(1)
    expect(stateOf("name")).toBe("Your step")
    for (const id of ["read", "cards", "meet", "handover"]) expect(stateOf(id)).toBe("Locked")
    expect(bodies()).toHaveLength(1)
    expect((screen.getByLabelText("Who takes over?") as HTMLSelectElement).value).toBe("new")
    const input = screen.getByLabelText("Their name") as HTMLInputElement
    expect(input.value).toBe("")
    expect(input.value).not.toMatch(/example/i)
    const name = screen.getByRole("button", { name: "Name" }) as HTMLButtonElement
    expect(name.disabled).toBe(true)
    fireEvent.change(input, { target: { value: "Taylor Example" } })
    expect(name.disabled).toBe(false)
    expect(screen.getByRole("button", { name: "Leave the role open" })).toBeTruthy()
    // No six-step leftovers.
    expect(screen.queryByText(/Fill the gaps|First 30 days|Meet and shadow/)).toBeNull()
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull()
  })

  it("someone already named for another open handover is not offered as the next officer", () => {
    // Sam is the named next President, so he is not on Treasurer's list; Jordan, named for nothing, still is.
    const s = patch(fresh(), "r-pres", { incomingId: "sam" })
    rolePage(s)
    const options = [...(screen.getByLabelText("Who takes over?") as HTMLSelectElement).options].map(o => o.textContent)
    expect(options.some(o => o!.startsWith("Sam Okafor"))).toBe(false)
    expect(options.some(o => o!.startsWith("Jordan Patel"))).toBe(true)
    cleanup()
    // Without that other handover Sam is offered, so the list above left him out for that reason only.
    rolePage(fresh())
    expect([...(screen.getByLabelText("Who takes over?") as HTMLSelectElement).options].some(o => o.textContent!.startsWith("Sam Okafor"))).toBe(true)
  })

  it("the President role cannot be left open", () => {
    rolePage(fresh(), "r-pres")
    expect(screen.queryByRole("button", { name: "Leave the role open" })).toBeNull()
  })

  it("a role left open can be handed to someone later: the lead names them from step 1, which opens a new round", () => {
    const open = act(fresh(), { kind: "complete", roleId: "r-fin", successor: { kind: "vacant" } })
    rolePage(open)
    expect(screen.getByTestId("handed-over").textContent).toMatch(/^Left open/)
    fireEvent.click(within(screen.getByTestId("step-name")).getByRole("button", { name: /Step 1/ }))
    expect(screen.queryByRole("button", { name: "Leave the role open" })).toBeNull() // nobody holds it any more
    fireEvent.change(screen.getByLabelText("Their name"), { target: { value: "Riley Example" } })
    fireEvent.click(screen.getByRole("button", { name: "Name" }))
    expect(screen.queryByTestId("handed-over")).toBeNull()
    expect(stateOf("name")).toBe("Done")
    expect(stateOf("read")).toBe("Waiting on Riley")
    cleanup()
    rolePage(as(open, "maya")) // a former officer, not the lead: nothing to do here
    expect(screen.queryByLabelText("Who takes over?")).toBeNull()
  })

  it("naming moves the page to step 2, which waits on the next officer; step 1 reopens read-only", () => {
    rolePage(fresh())
    fireEvent.change(screen.getByLabelText("Their name"), { target: { value: "Taylor Example" } })
    fireEvent.click(screen.getByRole("button", { name: "Name" }))
    expect(stateOf("name")).toBe("Done")
    expect(stateOf("read")).toBe("Waiting on Taylor")
    expect(bodies()).toHaveLength(1)
    expect(screen.getByTestId("learn-status-read").textContent).toBe("Taylor has read 0 of 6 documents.")
    fireEvent.click(within(screen.getByTestId("step-name")).getByRole("button", { name: /Step 1/ }))
    expect(bodies()).toHaveLength(1)
    expect(within(screen.getByTestId("step-name")).getByText(/Next officer:/)).toBeTruthy()
    expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy()
  })

  it("Undo takes the next officer off and opens step 1 again; naming the same name brings the same person back", () => {
    rolePage(fresh())
    fireEvent.change(screen.getByLabelText("Their name"), { target: { value: "Taylor Example" } })
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "taylor@example.test" } })
    fireEvent.click(screen.getByRole("button", { name: "Name" }))
    fireEvent.click(within(screen.getByTestId("step-name")).getByRole("button", { name: /Step 1/ }))
    fireEvent.click(screen.getByRole("button", { name: "Undo" }))
    expect(stateOf("name")).toBe("Your step")
    // The dropped name and email are free again: no "already has this name" or "already uses this email".
    fireEvent.change(screen.getByLabelText("Their name"), { target: { value: "Taylor Example" } })
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "taylor@example.test" } })
    expect(screen.queryByText(/already/)).toBeNull()
    expect((screen.getByRole("button", { name: "Name" }) as HTMLButtonElement).disabled).toBe(false)
  })

  it("the lead can open step 5 early: the tasks that will move and the blockers under a disabled button", () => {
    rolePage(named())
    fireEvent.click(within(screen.getByTestId("step-handover")).getByRole("button", { name: /Step 5/ }))
    const confirm = screen.getByRole("button", { name: "Confirm the handover" }) as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    const blockers = within(screen.getByTestId("handover-blockers")).getAllByRole("listitem").map(li => li.textContent)
    expect(blockers).toEqual(["Taylor has read 0 of 6 documents.", `Taylor has 0 of ${required.length} rule cards.`, "The one-on-one is not marked as done yet."])
    // The first five moving tasks by name (H5 review, finding 10), then a count of the rest.
    const moving = tasksThatMove(named(), "r-fin")
    expect(moving.map(n => n.title)).toContain("Reconcile September receipts")
    expect(within(screen.getByTestId("tasks-that-move")).getAllByRole("link").map(a => a.textContent)).toEqual(moving.slice(0, 5).map(n => n.title))
    expect(screen.getByTestId("tasks-that-move-more").textContent).toBe(`and ${moving.length - 5} more`)
  })

  it("the lead's step 4: We talked stays disabled while steps 2–3 are open; a day can be planned from today", () => {
    rolePage(named())
    fireEvent.click(within(screen.getByTestId("step-meet")).getByRole("button", { name: /Step 4/ }))
    expect((screen.getByRole("button", { name: "We talked" }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByLabelText("Plan a day (optional)") as HTMLInputElement).min).toBe("2026-10-31")
  })

  it("when every step before it is done, Confirm the handover is enabled with no blockers", () => {
    rolePage(ready())
    expect(stateOf("meet")).toBe("Done")
    expect(stateOf("handover")).toBe("Your step")
    expect((screen.getByRole("button", { name: "Confirm the handover" }) as HTMLButtonElement).disabled).toBe(false)
    expect(screen.queryByTestId("handover-blockers")).toBeNull()
  })

  it("outgoing officer: one status line and the Playbook tip link, no actions", () => {
    rolePage(as(named(), "maya"))
    expect(screen.getByTestId("outgoing-note").textContent).toContain("Taylor is on step 2 of 5.")
    expect(screen.getByRole("link", { name: "Leave tips in Playbook" }).getAttribute("href")).toBe("/playbook")
    expect(stateOf("read")).toBe("Waiting on Taylor")
    expect(screen.queryByRole("button", { name: "Name" })).toBeNull()
    // Their own role (2026-12-12): they may take the choice back, in step 1.
    fireEvent.click(within(screen.getByTestId("step-name")).getByRole("button", { name: /Step 1/ }))
    expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy()
  })

  it("outgoing officer before naming: may name their own successor (Juanxi 2026-12-12)", () => {
    rolePage(as(fresh(), "maya"))
    expect(stateOf("name")).toBe("Your step")
    expect(screen.getByRole("button", { name: "Name" })).toBeTruthy()
    cleanup()
    rolePage(as(fresh(), "sam"))
    expect(screen.queryByRole("button", { name: "Name" })).toBeNull()
  })

  it("next officer: step 2 is theirs and shows their learning step; no board link", async () => {
    const s = named()
    rolePage(as(s, incomingOf(s)))
    expect(stateOf("read")).toBe("Your step")
    // The real reading step, loaded lazily (W2's LearnSteps).
    expect((await screen.findByTestId("learn-read-count")).textContent).toBe("0 of 6 read")
    expect(screen.queryByRole("link", { name: "All handovers" })).toBeNull()
  })

  it("an officer outside this handover does not follow it", () => {
    rolePage(as(named(), "jordan"))
    expect(screen.queryByRole("list", { name: "Five steps" })).toBeNull()
    expect(screen.getByText(/Only the president and the officers handing over or taking over/)).toBeTruthy()
    // A way back: the board, which Jordan has (his own role's row).
    expect(screen.getByRole("link", { name: "All handovers" }).getAttribute("href")).toBe("/handoff")
  })

  it("a next officer who sees only their own role gets Playbook as the way back from a role they do not follow", () => {
    // /handoff would only send Taylor back to Treasurer, so the screen links to Playbook instead.
    const s = named()
    rolePage(as(s, incomingOf(s)), "r-events")
    expect(screen.getByText(/Only the president and the officers handing over or taking over/)).toBeTruthy()
    expect(screen.queryByRole("link", { name: "All handovers" })).toBeNull()
    expect(screen.getByRole("link", { name: "Playbook" }).getAttribute("href")).toBe("/playbook")
  })

  it("a role that no longer exists links back to the board", () => {
    rolePage(fresh(), "r-gone")
    expect(screen.getByText(/This role no longer exists/)).toBeTruthy()
    expect(screen.getByRole("link", { name: "All handovers" }).getAttribute("href")).toBe("/handoff")
  })

  it("after the handover: handed over to the next officer on the date; every step done", () => {
    const s = ready()
    rolePage(patch(s, "r-fin", { completed: true, completedOn: "2026-11-02" }))
    expect(screen.getByTestId("handed-over").textContent).toBe("Handed over to Taylor Example on Mon, Nov 2.")
    for (const id of ["name", "read", "cards", "meet", "handover"]) expect(stateOf(id)).toBe("Done")
    expect(within(screen.getByTestId("step-handover")).getByText(/Handed over to Taylor Example/)).toBeTruthy()
  })
})
