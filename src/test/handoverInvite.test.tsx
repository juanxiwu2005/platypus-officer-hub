import { afterEach, describe, expect, it } from "vitest"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { StoreProvider, reducer, loggedReducer, type appendLog } from "../data/store"
import { RailProvider } from "../components/rail/RailContext"
import { seedDemo } from "../data/seed"
import type { DemoState } from "../data/types"
import { invitationEmailProblem, type HandoffAction } from "../data/handoff"
import HandoverRolePage from "../pages/handover/RolePage"
import { ServerSessionContext } from "../server/session"

/**
 * Juanxi 2026-12-01: naming a new person as the next officer takes their email too, and the lead invites them with the club's join
 * link for them (a Gmail draft; Platypus sends nothing itself). The link opens the member welcome pages (the onboarding port).
 */
const act = (s: DemoState, action: HandoffAction) => reducer(s, { type: "handoffAction", action })
const as = (s: DemoState, viewerId: string): DemoState => ({ ...s, viewerId })
const fresh = (): DemoState => as(seedDemo(undefined, "v2"), "alex")
const name = (s: DemoState, email?: string) => act(s, { kind: "setIncoming", roleId: "r-fin", successor: { kind: "new", name: "Taylor Example", ...(email !== undefined ? { email } : {}) } })
const taylor = (s: DemoState) => s.people.find(p => p.id === s.handoffRoles.find(h => h.roleId === "r-fin")?.incomingId)
const rolePage = (initial: DemoState) => render(<MemoryRouter initialEntries={["/handoff/r-fin"]}><StoreProvider initial={initial}><RailProvider><main><HandoverRolePage roleId="r-fin" /></main></RailProvider></StoreProvider></MemoryRouter>)
afterEach(cleanup)

describe("naming a new person with an email", () => {
  it("keeps the email given (trimmed, lower case); without one, no email until they join", () => {
    expect(taylor(name(fresh(), "  Taylor.Example@Example.ORG "))?.email).toBe("taylor.example@example.org")
    expect(taylor(name(fresh()))?.email).toBe("")
  })
  it("refuses an email that is not one, or that someone in the club already uses", () => {
    const s = fresh()
    expect(name(s, "not an email")).toBe(s)
    expect(name(s, "maya.chen@example.org")).toBe(s)
    expect(invitationEmailProblem(s, "not an email")).toMatch(/Enter an email address/)
    expect(invitationEmailProblem(s, "MAYA.CHEN@example.org")).toMatch(/already uses/)
    expect(invitationEmailProblem(s, "")).toBeNull()
  })
  it("the action log keeps only whether an email was given, never the address", () => {
    const root = loggedReducer({ app: fresh(), log: [] as ReturnType<typeof appendLog> }, { action: { type: "handoffAction", action: { kind: "setIncoming", roleId: "r-fin", successor: { kind: "new", name: "Taylor Example", email: "taylor@example.org" } } }, at: 1_800_000_000_000 })
    expect(taylor(root.app)?.email).toBe("taylor@example.org")
    const payload = JSON.stringify(root.log)
    expect(payload).not.toContain("taylor@example.org")
    expect(payload).toContain('"emailGiven":true')
  })
})

describe("the invite action", () => {
  it("only someone who manages the handover can record the day the invitation went out (2026-12-12)", () => {
    const s = name(fresh(), "taylor@example.org")
    expect(act(as(s, "sam"), { kind: "invite", roleId: "r-fin" })).toEqual(as(s, "sam"))
    // The outgoing Treasurer manages their own role's handover.
    expect(taylor(act(as(s, "maya"), { kind: "invite", roleId: "r-fin" }))?.invitationConfirmedOn).toBe(s.today)
    const sent = act(s, { kind: "invite", roleId: "r-fin" })
    expect(taylor(sent)?.invitationConfirmedOn).toBe(s.today)
    expect(taylor(sent)?.invitedOn).toBeUndefined()
    expect(act(sent, { kind: "invite", roleId: "r-fin" })).toBe(sent) // the same day again changes nothing
  })
  it("someone already in the club is not invited", () => {
    const s = act(fresh(), { kind: "setIncoming", roleId: "r-fin", successor: { kind: "existing", personId: "sam" } })
    expect(act(s, { kind: "invite", roleId: "r-fin" })).toBe(s)
  })
})

describe("the role page", () => {
  it("the name step asks for the email and says what is wrong with it; Name stays off until it is fixed", () => {
    rolePage(fresh())
    const step = screen.getByTestId("step-name")
    fireEvent.change(within(step).getByLabelText("Their name"), { target: { value: "Taylor Example" } })
    const email = within(step).getByLabelText("Email")
    fireEvent.change(email, { target: { value: "taylor@" } })
    expect(within(step).getByText(/Enter an email address/)).toBeTruthy()
    expect((within(step).getByRole("button", { name: "Name" }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(email, { target: { value: "taylor@example.org" } })
    expect((within(step).getByRole("button", { name: "Name" }) as HTMLButtonElement).disabled).toBe(false)
  })
  it("requesting a Gmail draft and reporting a sent invitation are separate actions", () => {
    rolePage(name(fresh(), "taylor@example.org"))
    const panel = screen.getByTestId("handover-invite")
    expect(within(panel).getByTestId("invite-status").textContent).toBe("Prepare an invitation for Taylor.")
    const send = within(panel).getByRole("link", { name: "Open Gmail draft" })
    const href = new URL(send.getAttribute("href")!)
    expect(href.host).toBe("mail.google.com")
    expect(href.searchParams.get("to")).toBe("taylor@example.org")
    const body = href.searchParams.get("body")!
    expect(body).toContain("a handover demo link for Treasurer")
    expect(body).toContain("Works only in the browser where the club was set up.")
    expect(body).toMatch(/#\/join\?invite=[^&\s]+&person=incoming%3A/)
    fireEvent.click(send)
    expect(within(panel).getByTestId("invite-status").textContent).toBe("Gmail draft requested. Confirm here after you send it.")
    fireEvent.click(within(panel).getByRole("button", { name: "I sent the invitation" }))
    expect(within(panel).getByTestId("invite-status").textContent).toMatch(/^You reported sending the invitation on /)
    expect(within(panel).getByRole("link", { name: "Open Gmail draft" })).toBeTruthy()
  })
  it("on the server the invitation is a real join link: no demo or browser wording, and the note says who can use it", () => {
    const s = name(fresh(), "taylor@example.org")
    render(<MemoryRouter initialEntries={["/handoff/r-fin"]}><ServerSessionContext.Provider value={{ email: "alex@example.org", menu: null }}><StoreProvider initial={s}><RailProvider><main><HandoverRolePage roleId="r-fin" /></main></RailProvider></StoreProvider></ServerSessionContext.Provider></MemoryRouter>)
    const panel = screen.getByTestId("handover-invite")
    const body = new URL(within(panel).getByRole("link", { name: "Open Gmail draft" }).getAttribute("href")!).searchParams.get("body")!
    expect(body).toContain(`Here is your link to join ${s.org.name} on Platypus as the next Treasurer.`)
    expect(body).toMatch(/#\/join\?invite=[^&\s]+&person=incoming%3A/)
    expect(body).not.toMatch(/demo|browser/i)
    expect(panel.textContent).toContain(`Anyone with this link can join ${s.org.name}. Send it only to Taylor.`)
    expect(panel.textContent).not.toMatch(/demo|browser/i)
  })
  it("keeps a legacy Gmail draft date without treating it as confirmation", () => {
    const s = name(fresh(), "taylor@example.org")
    taylor(s)!.invitedOn = s.today
    rolePage(s)
    const panel = screen.getByTestId("handover-invite")
    expect(within(panel).getByTestId("invite-status").textContent).toMatch(/^Gmail draft requested on .+\. Delivery is unconfirmed\./)
  })
  it("no invitation for someone already in the club, for an officer outside the role's line, or once they have joined", () => {
    const { unmount } = rolePage(act(fresh(), { kind: "setIncoming", roleId: "r-fin", successor: { kind: "existing", personId: "sam" } }))
    expect(screen.queryByTestId("handover-invite")).toBeNull()
    unmount()
    const s = name(fresh(), "taylor@example.org")
    const second = rolePage(as(s, "sam"))
    expect(screen.queryByTestId("handover-invite")).toBeNull()
    second.unmount()
    const joined = { ...s, people: s.people.map(p => p.id === taylor(s)!.id ? { ...p, setupCompletedOn: s.today } : p) }
    rolePage(joined)
    expect(screen.queryByTestId("handover-invite")).toBeNull()
    expect(screen.getByTestId("invite-status").textContent).toBe("Taylor completed setup in this browser.")
  })
})
