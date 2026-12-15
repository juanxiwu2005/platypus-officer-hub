import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { seedDemo } from "../data/seed"
import { reducer, StoreProvider, type Action, type RemoteStore } from "../data/store"
import type { DemoState } from "../data/types"
import { AccountSetupFinish } from "./AccountSetupFinish"

// F-01: a founder's club starts in automatic mode only where this site really emails it. Fictional seed club only.
// The signed-in build's answer (useAutomaticReminderEmail reads the server's snapshot through ClubSync; see sync.test.ts).
const site = vi.hoisted(() => ({ automatic: false }))
vi.mock("../server/session", async orig => ({ ...(await orig<typeof import("../server/session")>()), useAutomaticReminderEmail: () => site.automatic }))

function founderClub(mode: "auto_email" | "review_then_auto"): DemoState {
  const s = seedDemo(undefined, "v2")
  const people = s.people.map(p => p.id === s.viewerId ? {
    ...p, accountSetup: "founder" as const, accountEmail: "founder@example.org",
    freeSlots: p.freeSlots.length ? p.freeSlots : [{ day: 1, from: "18:00", to: "20:00" }],
  } : p)
  return { ...s, people, org: { ...s.org, settings: { ...s.org.settings, reminderMode: mode } } }
}

function finish(initial: DemoState, automaticReminderEmail: boolean) {
  const sent: Action[] = []
  let apply: (state: DemoState) => void = () => {}
  let current = initial
  const remote: RemoteStore = {
    send: vi.fn(),
    confirmPlan: vi.fn(async () => false),
    attach: receive => { apply = receive; return () => {} },
    confirm: vi.fn<RemoteStore["confirm"]>(async action => { sent.push(action); current = reducer(current, action); apply(current); return true }),
  }
  site.automatic = automaticReminderEmail
  const person = initial.people.find(p => p.id === initial.viewerId)!
  const onComplete = vi.fn()
  render(<MemoryRouter>
    <StoreProvider initial={initial} remote={remote}><AccountSetupFinish person={person} onComplete={onComplete} /></StoreProvider>
  </MemoryRouter>)
  return { sent, onComplete }
}

const savedMode = (sent: Action[]) => sent.flatMap(action => action.type === "saveClubRules" ? [action.rules.reminderMode] : [])

afterEach(() => { cleanup(); site.automatic = false })

describe("founder account setup", () => {
  it("founder setup saves review mode when automatic email is unavailable", async () => {
    const { sent, onComplete } = finish(founderClub("auto_email"), false)
    expect(screen.getByText(/Officers send task reminders from Today/)).toBeTruthy()
    expect(screen.queryByText(/Platypus automatically emails members/)).toBeNull()
    fireEvent.click(screen.getByRole("checkbox"))
    fireEvent.click(screen.getByRole("button", { name: "Finish setup" }))
    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1))
    expect(savedMode(sent)).toEqual(["review_then_auto"])
  })

  it("keeps automatic mode where this site emails the club", async () => {
    const { sent, onComplete } = finish(founderClub("review_then_auto"), true)
    expect(screen.getByText(/Platypus automatically emails members/)).toBeTruthy()
    fireEvent.click(screen.getByRole("checkbox"))
    fireEvent.click(screen.getByRole("button", { name: "Finish setup" }))
    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1))
    expect(savedMode(sent)).toEqual(["auto_email"])
  })
})
