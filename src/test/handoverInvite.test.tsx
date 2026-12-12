import { afterEach, describe, expect, it } from "vitest"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { StoreProvider, reducer, loggedReducer, type appendLog } from "../data/store"
import { RailProvider } from "../components/rail/RailContext"
import { seedDemo } from "../data/seed"
import type { DemoState } from "../data/types"
import { invitationEmailProblem, type HandoffAction } from "../data/handoff"
import HandoverRolePage from "../pages/handover/RolePage"
import { ServerSessionContext, type ServerSession } from "../server/session"
import { vi } from "vitest"

/**
 * Juanxi 2026-12-01: naming a new person as the next officer takes their email too, and the lead invites them with the club's join
 * link for them. Juanxi 2026-12-12: on the server Platypus sends that email itself, after a Send / Cancel window; without email set
 * up (or in a browser-only club) the lead still opens a Gmail draft.
 */
const act = (s: DemoState, action: HandoffAction) => reducer(s, { type: "handoffAction", action })
const as = (s: DemoState, viewerId: string): DemoState => ({ ...s, viewerId })
const fresh = (): DemoState => as(seedDemo(undefined, "v2"), "alex")
const name = (s: DemoState, email?: string) => act(s, { kind: "setIncoming", roleId: "r-fin", successor: { kind: "new", name: "Taylor Example", ...(email !== undefined ? { email } : {}) } })
const taylor = (s: DemoState) => s.people.find(p => p.id === s.handoffRoles.find(h => h.roleId === "r-fin")?.incomingId)
const rolePage = (initial: DemoState) => render(<MemoryRouter initialEntries={["/handoff/r-fin"]}><StoreProvider initial={initial}><RailProvider><main><HandoverRolePage roleId="r-fin" /></main></RailProvider></StoreProvider></MemoryRouter>)
afterEach(cleanup)

describe("naming a new person with an email", () => {
  it("keeps the email given (trimmed, lower case); without one, a fictional example.org address as before", () => {
    expect(taylor(name(fresh(), "  Taylor.Example@Example.ORG "))?.email).toBe("taylor.example@example.org")
    expect(taylor(name(fresh()))?.email).toMatch(/@example\.org$/)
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
  it("only someone who manages the handover can record the day the invitation went out", () => {
    const s = name(fresh(), "taylor@example.org")
    expect(act(as(s, "sam"), { kind: "invite", roleId: "r-fin" })).toEqual(as(s, "sam"))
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
    expect(body).toContain("You are taking over Treasurer in")
    expect(body).not.toMatch(/demo/i)
    expect(within(panel).getByText("Works only in the browser where the club was set up.")).toBeTruthy()
    expect(body).toMatch(/#\/join\?invite=[^&\s]+&person=incoming%3A/)
    fireEvent.click(send)
    expect(within(panel).getByTestId("invite-status").textContent).toBe("Gmail draft requested. Confirm here after you send it.")
    fireEvent.click(within(panel).getByRole("button", { name: "I sent the invitation" }))
    expect(within(panel).getByTestId("invite-status").textContent).toMatch(/^You reported sending the invitation on /)
    expect(within(panel).getByRole("link", { name: "Open Gmail draft" })).toBeTruthy()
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
    expect(screen.getByTestId("invite-status").textContent).toBe("Taylor has joined Platypus.")
  })
})

describe("Platypus sends the invitation itself (server, Juanxi 2026-12-12)", () => {
  const serverPage = (initial: DemoState, send: (roleId: string) => Promise<{ sentTo: string }>, available = true) => {
    const session: ServerSession = { email: null, menu: null, handoverInvite: { available, send } }
    return render(<MemoryRouter initialEntries={["/handoff/r-fin"]}><StoreProvider initial={initial}><RailProvider><ServerSessionContext.Provider value={session}>
      <main><HandoverRolePage roleId="r-fin" /></main></ServerSessionContext.Provider></RailProvider></StoreProvider></MemoryRouter>)
  }
  const nameOnPage = (email: string) => {
    const step = screen.getByTestId("step-name")
    fireEvent.change(within(step).getByLabelText("Their name"), { target: { value: "Taylor Example" } })
    fireEvent.change(within(step).getByLabelText("Email"), { target: { value: email } })
    fireEvent.click(within(step).getByRole("button", { name: "Name" }))
  }

  it("right after naming, a window asks whether to email them; Send sends once and the panel says so", async () => {
    const send = vi.fn(async () => ({ sentTo: "taylor@example.test" }))
    serverPage(fresh(), send)
    nameOnPage("taylor@example.test")
    const dialog = await screen.findByRole("dialog", { name: "Send email invitation to Taylor?" })
    expect(dialog.textContent).toContain("taylor@example.test")
    fireEvent.click(within(dialog).getByRole("button", { name: "Send" }))
    expect(await screen.findByText("Platypus emailed the invitation to taylor@example.test.")).toBeTruthy()
    expect(send).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledWith("r-fin")
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(screen.queryByRole("link", { name: "Open Gmail draft" })).toBeNull()
  })

  it("Cancel sends nothing, and the Send invitation email button asks again later", async () => {
    const send = vi.fn(async () => ({ sentTo: "taylor@example.test" }))
    serverPage(fresh(), send)
    nameOnPage("taylor@example.test")
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }))
    expect(send).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Send invitation email" }))
    expect(await screen.findByRole("dialog", { name: "Send email invitation to Taylor?" })).toBeTruthy()
  })

  it("shows the server's reason when the email can't go out, and keeps the window open to try again", async () => {
    const send = vi.fn(async () => { throw new Error("During testing, Platypus only emails the test addresses.") })
    serverPage(fresh(), send)
    nameOnPage("taylor@example.test")
    const dialog = await screen.findByRole("dialog")
    fireEvent.click(within(dialog).getByRole("button", { name: "Send" }))
    expect(await within(dialog).findByRole("alert")).toBeTruthy()
    expect(within(dialog).getByRole("alert").textContent).toBe("During testing, Platypus only emails the test addresses.")
  })

  it("no window without an email, and none while email is not set up for the club", () => {
    const send = vi.fn(async () => ({ sentTo: "" }))
    serverPage(fresh(), send)
    fireEvent.change(within(screen.getByTestId("step-name")).getByLabelText("Their name"), { target: { value: "Taylor Example" } })
    fireEvent.click(within(screen.getByTestId("step-name")).getByRole("button", { name: "Name" }))
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(screen.getByTestId("invite-status").textContent).toMatch(/^There is no email for Taylor\./)
    cleanup()
    serverPage(fresh(), send, false)
    nameOnPage("taylor@example.test")
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(screen.getByRole("link", { name: "Open Gmail draft" })).toBeTruthy()
  })

  it("after it was sent today the button waits until tomorrow", () => {
    const s = act(name(fresh(), "taylor@example.test"), { kind: "invite", roleId: "r-fin" })
    serverPage(s, vi.fn())
    expect(screen.getByTestId("invite-status").textContent).toMatch(/^Platypus emailed the invitation to taylor@example\.test on /)
    expect((screen.getByRole("button", { name: "Invitation sent" }) as HTMLButtonElement).disabled).toBe(true)
  })

  it("Undo after the email went out asks first, because the link in that email stops working", () => {
    const s = act(name(fresh(), "taylor@example.test"), { kind: "invite", roleId: "r-fin" })
    serverPage(s, vi.fn())
    fireEvent.click(within(screen.getByTestId("step-name")).getByRole("button", { name: /Step 1/ }))
    fireEvent.click(screen.getByRole("button", { name: "Undo" }))
    const dialog = screen.getByRole("dialog", { name: "Take Taylor Example off this handover?" })
    fireEvent.click(within(dialog).getByRole("button", { name: "Undo" }))
    expect(screen.getByLabelText("Their name")).toBeTruthy()
  })
})
