import { readFileSync } from "node:fs"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen, within } from "@testing-library/react"
import { HashRouter, MemoryRouter } from "react-router-dom"
import App from "../App"
import { StoreProvider } from "../data/store"
import { seedDemo } from "../data/seed"
import { act as handoffAct } from "./handoverHelpers"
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

describe("the rail", () => {
  it("has no handoff detail any more: the handover is a page, and nothing in src opens it in the rail (H5 review, finding 14)", () => {
    for (const file of ["src/components/rail/Rail.tsx", "src/components/rail/RailContext.tsx"]) {
      expect(readFileSync(file, "utf8"), file).not.toMatch(/kind:\s*"handoff"|case "handoff"|OpenHandover/)
    }
  })
})

describe("the naming notice in the inbox", () => {
  const notice = (id: string, recipientId: string): Notice => ({ id, recipientId, nodeId: "", kind: "info", text: "You are taking over Treasurer. Your handover has five steps.", createdOn: "2026-10-28", read: false })
  const plain = (): DemoState => as({ ...seedDemo(), handoff: null, handoffRoles: [] }, "alex")
  const named = (s: DemoState) => s.notifications.filter(n => n.id.startsWith("handoff-named:"))

  it("opens the role's page for a notice the reducer sends to someone already in the club (H5 review, finding 1)", () => {
    const s = handoffAct(plain(), { kind: "setIncoming", roleId: "r-fin", successor: { kind: "existing", personId: "sam" } })
    const [n] = named(s)
    expect(n.recipientId).toBe("sam")
    expect(n.id.endsWith(":sam:sam")).toBe(false) // the recipient is in the id once
    expect(noticeTo(n)).toBe("/handoff/r-fin")
  })

  it("opens the role's page for a notice the reducer sends to a new person, whose id has colons", () => {
    const s = handoffAct(plain(), { kind: "setIncoming", roleId: "r-fin", successor: { kind: "new", name: "Taylor Example" } })
    const [n] = named(s)
    expect(n.recipientId).toMatch(/^incoming:.*:r-fin$/)
    expect(noticeTo(n)).toBe("/handoff/r-fin")
  })

  it("still opens the role's page for notices saved before the fix, which carry the recipient twice", () => {
    const taylor = "incoming:season:2026-10-26:r-fin"
    expect(noticeTo(notice(`handoff-named:season:2026-10-26:r-fin:${taylor}:${taylor}`, taylor))).toBe("/handoff/r-fin")
    expect(noticeTo(notice("handoff-named:season:2026-10-26:r-events:sam:sam", "sam"))).toBe("/handoff/r-events")
    expect(noticeTo(notice("handoff-named:season:x:r-fin:sam", "someone-else"))).toBe("/handoff") // malformed: the board
    expect(noticeTo({ ...notice("n-1", "sam"), nodeId: "t-recon" })).toBe("/tasks?node=t-recon")
  })

  it("links the inbox row there", () => {
    const s = handoffAct(as(demo(), "alex"), { kind: "setIncoming", roleId: "r-fin", successor: { kind: "existing", personId: "sam" } })
    const [n] = named(s)
    render(<MemoryRouter><StoreProvider initial={as(s, "sam")}><PrivateInbox /></StoreProvider></MemoryRouter>)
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

  it("answers a new officer's first-week questions with the five steps, not the retired first-week list (H5 review, finding 13)", async () => {
    const s = { ...demo(), aiEnabled: false }
    const steps = [...HANDOVER_STEP_IDS.map((id, i) => `${i + 1}. ${HANDOVER_STEP_TITLES[id]}`), "Each step opens when the one before it is done."].join("\n")
    // Functional multilingual input: the Chinese word for "handover" keeps reaching the same local answer.
    for (const q of ["What does a new officer need?", "What should I do in week one?", "\u4ea4\u63a5"]) {
      const reply = await respond(q, s, "alex", null, "/", [])
      expect(reply.cards, q).toEqual([{ kind: "text", text: steps }])
      expect(reply.source, q).toBe("Handover steps")
    }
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
