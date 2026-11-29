import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { HashRouter, MemoryRouter, useLocation } from "react-router-dom"
import App from "../App"
import { StoreProvider } from "../data/store"
import { seedDemo } from "../data/seed"
import { RailProvider, useRail } from "../components/rail/RailContext"
import { Rail } from "../components/rail/Rail"
import { isCurrent, PAGES } from "../routes"
import { respond, suggestionsFor } from "../lib/assistant"
import { HANDOVER_STEP_IDS, HANDOVER_STEP_TITLES } from "../lib/handoverSteps"
import { handoffEntryText } from "../pages/Playbook"
import { READING_IDS } from "../data/learning/progress"
import { noticeTo, PrivateInbox } from "../components/PrivateInbox"
import type { DemoState, Notice } from "../data/types"

/**
 * The five-step handover (docs/feedback-fix/HANDOFF_FIVE_STEP_CONTRACT.md §5, W4): one role's handover is a page at
 * /handoff/<roleId>, Playbook stays the current navigation item there, the rail no longer shows a handoff wizard, and
 * Playbook's link counts the open handovers the viewer can see on the board.
 */
vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} })
beforeEach(() => { window.localStorage.clear(); window.sessionStorage.clear() })
afterEach(cleanup)

const demo = (): DemoState => seedDemo(undefined, "v2")
const as = (s: DemoState, viewerId: string): DemoState => ({ ...s, viewerId })
const withRole = (s: DemoState, roleId: string, patch: object): DemoState => ({ ...s, handoffRoles: s.handoffRoles.map(r => r.roleId === roleId ? { ...r, ...patch } : r) })

describe("the role page route", () => {
  it("keeps Playbook the current navigation item on /handoff and on a role's page", () => {
    const playbook = PAGES.find(p => p.path === "/playbook")!
    for (const path of ["/playbook", "/handoff", "/handoff/r-events"]) expect(isCurrent(playbook, path), path).toBe(true)
    expect(isCurrent(playbook, "/handoffs")).toBe(false)
    expect(PAGES.find(p => p.path === "/handoff")!.group).toBe("sub")
  })

  it("opens /handoff/<roleId> as the role's handover page, with Playbook current in the navigation", async () => {
    window.location.hash = "#/handoff/r-events"
    render(<StoreProvider initial={demo()}><HashRouter><App /></HashRouter></StoreProvider>)
    expect(await screen.findByRole("heading", { level: 1, name: "Events lead handover" })).toBeTruthy()
    const nav = screen.getByRole("navigation", { name: "Sections" })
    expect(within(nav).getByRole("link", { name: "Playbook" }).getAttribute("aria-current")).toBe("page")
  })
})

function Probe() {
  const rail = useRail()
  const location = useLocation()
  return <>
    <button type="button" onClick={() => rail.show({ kind: "handoff", roleId: "r-fin" })}>Open Treasurer</button>
    <output data-testid="where">{location.pathname}</output>
    <output data-testid="detail">{rail.detail ? rail.detail.kind : "none"}</output>
  </>
}

describe("the rail", () => {
  it("a handoff detail opens the role's page and closes Details instead of showing a wizard", async () => {
    render(<MemoryRouter initialEntries={["/handoff"]}><StoreProvider initial={demo()}><RailProvider><Probe /><Rail /></RailProvider></StoreProvider></MemoryRouter>)
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Open Treasurer" })) })
    expect(screen.getByTestId("where").textContent).toBe("/handoff/r-fin")
    expect(screen.getByTestId("detail").textContent).toBe("none")
    expect(screen.queryByRole("button", { name: /^Step \d: / })).toBeNull()
  })
})

describe("the naming notice in the inbox", () => {
  const notice = (id: string, recipientId: string): Notice => ({ id, recipientId, nodeId: "", kind: "info", text: "You are taking over Treasurer. Your handover has five steps.", createdOn: "2026-10-28", read: false })

  it("opens the role's handover page, not an empty task link", () => {
    // Person ids of someone new contain colons themselves; the id ends with the recipient's id.
    const taylor = "incoming:season:2026-10-26:r-fin"
    expect(noticeTo(notice(`handoff-named:season:2026-10-26:r-fin:${taylor}`, taylor))).toBe("/handoff/r-fin")
    expect(noticeTo(notice("handoff-named:season:2026-10-26:r-events:sam", "sam"))).toBe("/handoff/r-events")
    expect(noticeTo(notice("handoff-named::r-fin:sam", "sam"))).toBe("/handoff/r-fin") // no season
    expect(noticeTo(notice("handoff-named:season:x:r-fin:sam", "someone-else"))).toBe("/handoff") // malformed: the board
    expect(noticeTo({ ...notice("n-1", "sam"), nodeId: "t-recon" })).toBe("/tasks?node=t-recon")
  })

  it("links the inbox row there", () => {
    const s = demo()
    const n = notice("handoff-named:season:2026-10-26:r-fin:sam", "sam")
    render(<MemoryRouter><StoreProvider initial={{ ...as(s, "sam"), notifications: [...s.notifications, n] }}><PrivateInbox /></StoreProvider></MemoryRouter>)
    expect(screen.getByRole("link", { name: n.text }).getAttribute("href")).toBe("/handoff/r-fin")
  })
})

describe("Ask on a role's page", () => {
  it("offers Handoff's chips there, and the steps chip lists the five steps locally", async () => {
    const s = { ...demo(), aiEnabled: false }
    expect(suggestionsFor("/handoff/r-events", s)).toEqual(suggestionsFor("/handoff", s))
    expect(suggestionsFor("/handoff", s)).toContain("What are the handover steps?")
    const reply = await respond("What are the handover steps?", s, "alex", null, "/handoff/r-events", [])
    expect(reply.cards).toEqual([{ kind: "text", text: [...HANDOVER_STEP_IDS.map((id, i) => `${i + 1}. ${HANDOVER_STEP_TITLES[id]}`), "Each step opens when the one before it is done."].join("\n") }])
  })
})

describe("Playbook's link to Handoff", () => {
  it("counts the open handovers the president sees, and leaves out finished ones", () => {
    expect(handoffEntryText(demo())).toBe("Handoff in progress · 5 roles")
    expect(handoffEntryText(withRole(demo(), "r-events", { completed: true }))).toBe("Handoff in progress · 4 roles")
  })

  it("counts only the roles another officer can see on the board", () => {
    // Maya hands over the Treasurer role and sees only that one.
    expect(handoffEntryText(as(demo(), "maya"))).toBe("Handoff in progress · 1 role")
    expect(handoffEntryText(as(withRole(demo(), "r-fin", { completed: true }), "maya"))).toBe("Handoff workspace")
  })

  it("shows a next officer their own step of five", () => {
    const named = withRole(demo(), "r-fin", { incomingId: "sam" })
    expect(handoffEntryText(as(named, "sam"))).toBe("Your handover · step 2 of 5")
    // Six of six documents read: step 3 (the rule cards) is next.
    const read: DemoState = { ...named, learning: { ...named.learning, sam: { read: [...READING_IDS], known: [] } } }
    expect(handoffEntryText(as(read, "sam"))).toBe("Your handover · step 3 of 5")
  })

  it("shows the workspace link when nothing is open", () => {
    expect(handoffEntryText({ ...demo(), handoff: null, handoffRoles: [] })).toBe("Handoff workspace")
  })
})
