import { afterEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { seedDemo } from "../data/seed"
import { STORAGE_KEY, StoreProvider, appendLog, buildExport, loadStateWithNotice, reducer, useStore, type RemoteStore } from "../data/store"
import { whyRefused, withLocalCalendarLinks } from "../data/settings"
import type { DemoState } from "../data/types"
import { personalize } from "../server/core"
import { MoveCalendarLink } from "../server/client/Workspace"
import { linkKey, oldLinkKey, readCalendarLink, saveCalendarLink } from "../lib/calendarLink"
import StartHere, { setupSteps } from "../components/settings/StartHere"
import { SettingsNavContext, type SettingsTab } from "../components/settings/settingsNav"

/*
 * Settings redesign, 2026-12-05 (DECISIONS.md §2, §3, §9c; REVIEW.md §7). Fictional seed club only.
 * The calendar link moved from this browser into the person's record: these tests show the move from old data, who may set it,
 * that the server sends each member only their own, and that the log and the study export never carry it.
 */
const LINK = "https://calendar.google.com/calendar/ical/fictional/private-x/basic.ics"
const ICLOUD = "webcal://p01-caldav.icloud.com/published/2/fictional"
const club = (viewerId = "alex"): DemoState => ({ ...seedDemo(undefined, "v2"), viewerId })
const person = (s: DemoState, id: string) => s.people.find(p => p.id === id)!
afterEach(() => { cleanup(); localStorage.clear() })

describe("saveCalendarLink", () => {
  it("keeps the viewer's own link, trimmed, and removes it with an empty link that stays empty", () => {
    const s = reducer(club(), { type: "saveCalendarLink", personId: "alex", link: `  ${LINK} ` })
    expect(person(s, "alex").calendarLink).toBe(LINK)
    expect(reducer(s, { type: "saveCalendarLink", personId: "alex", link: LINK })).toBe(s)
    const off = reducer(s, { type: "saveCalendarLink", personId: "alex", link: "" })
    expect(person(off, "alex").calendarLink).toBe("")
  })

  it("refuses another officer's link and a link from another site", () => {
    const s = club()
    expect(whyRefused(s, { type: "saveCalendarLink", personId: "maya", link: LINK })).toMatchObject({ reason: "denied" })
    expect(reducer(s, { type: "saveCalendarLink", personId: "maya", link: LINK })).toBe(s)
    expect(whyRefused(s, { type: "saveCalendarLink", personId: "alex", link: "https://example.com/cal.ics" })).toMatchObject({ reason: "invalid" })
    expect(reducer(s, { type: "saveCalendarLink", personId: "alex", link: "https://example.com/cal.ics" })).toBe(s)
  })
})

describe("migration: a link an earlier build kept in this browser", () => {
  it("moves into the person's record when they never set one, from either old key, and only a valid link", () => {
    localStorage.setItem(oldLinkKey("alex"), LINK)
    localStorage.setItem(linkKey("maya"), ICLOUD)
    localStorage.setItem(linkKey("sam"), "https://example.com/not-a-calendar.ics")
    const s = club()
    const moved = withLocalCalendarLinks(s, readCalendarLink)
    expect(person(moved, "alex").calendarLink).toBe(LINK)
    expect(person(moved, "maya").calendarLink).toBe(ICLOUD)
    expect(person(moved, "sam").calendarLink).toBeUndefined()
    // Everything else in the record is as it was.
    expect({ ...moved, people: [] }).toEqual({ ...s, people: [] })
    expect(withLocalCalendarLinks(s, () => "")).toBe(s)
  })

  it("never brings back a link the officer removed or replaces one already set", () => {
    localStorage.setItem(linkKey("alex"), LINK)
    localStorage.setItem(linkKey("maya"), LINK)
    const s = { ...club(), people: club().people.map(p => p.id === "alex" ? { ...p, calendarLink: "" } : p.id === "maya" ? { ...p, calendarLink: ICLOUD } : p) }
    const after = withLocalCalendarLinks(s, readCalendarLink)
    expect(person(after, "alex").calendarLink).toBe("")
    expect(person(after, "maya").calendarLink).toBe(ICLOUD)
  })

  it("runs when the browser demo loads saved data from before the change", () => {
    const old = club()
    expect(old.people.every(p => p.calendarLink === undefined)).toBe(true)
    localStorage.setItem(STORAGE_KEY, JSON.stringify(old))
    saveCalendarLink("alex", LINK)
    const { state } = loadStateWithNotice()
    expect(person(state, "alex").calendarLink).toBe(LINK)
    expect(state.org.goals).toEqual(old.org.goals)
    expect(person(state, "maya").busyWeeks).toEqual(person(old, "maya").busyWeeks)
  })

  function legacyMove() {
    saveCalendarLink("alex", LINK)
    const initial = club()
    let current: DemoState | undefined
    let apply: (state: DemoState) => void = () => {}
    let answer: (accepted: boolean) => void = () => {}
    const remote: RemoteStore = {
      send: vi.fn(),
      confirmPlan: vi.fn(async () => false),
      attach: receive => { apply = receive; return () => {} },
      confirm: vi.fn<RemoteStore["confirm"]>(action => new Promise(resolve => {
        answer = accepted => { if (accepted) apply(reducer(initial, action)); resolve(accepted) }
      })),
    }
    function Probe() { current = useStore().state; return null }
    render(<StoreProvider initial={initial} remote={remote}><Probe /><MoveCalendarLink sync={{ ownPersonId: "alex", actingAs: null }} /></StoreProvider>)
    expect(remote.confirm).toHaveBeenCalledExactlyOnceWith({ type: "saveCalendarLink", personId: "alex", link: LINK, onlyIfUnset: true })
    expect(person(current!, "alex").calendarLink).toBeUndefined()
    expect(readCalendarLink("alex")).toBe(LINK)
    return { answer, state: () => current! }
  }

  it("server mode: clears the legacy browser copy only after acknowledging the move", async () => {
    const pending = legacyMove()
    await act(async () => pending.answer(true))
    expect(person(pending.state(), "alex").calendarLink).toBe(LINK)
    expect(localStorage.getItem(linkKey("alex"))).toBeNull()
  })

  it("server mode: retains the browser copy when the move is refused", async () => {
    const pending = legacyMove()
    await act(async () => pending.answer(false))
    expect(person(pending.state(), "alex").calendarLink).toBeUndefined()
    expect(readCalendarLink("alex")).toBe(LINK)
  })

  it("server mode: retains a newer browser copy when an earlier move is acknowledged", async () => {
    const pending = legacyMove()
    saveCalendarLink("alex", ICLOUD)
    await act(async () => pending.answer(true))
    expect(person(pending.state(), "alex").calendarLink).toBe(LINK)
    expect(readCalendarLink("alex")).toBe(ICLOUD)
  })

  it("does not overwrite a link or a removal saved on another device after the migration began", () => {
    const initial = club()
    const move = { type: "saveCalendarLink", personId: "alex", link: LINK, onlyIfUnset: true } as const
    for (const link of [ICLOUD, ""]) {
      const latest = reducer(initial, { type: "saveCalendarLink", personId: "alex", link })
      expect(reducer(latest, move)).toBe(latest)
    }
  })

  it("server mode: never moves a link while viewing as someone else", () => {
    saveCalendarLink("alex", LINK)
    let current: DemoState | undefined
    function Probe() { current = useStore().state; return null }
    render(<StoreProvider initial={club()}><Probe /><MoveCalendarLink sync={{ ownPersonId: "alex", actingAs: "maya" }} /></StoreProvider>)
    expect(person(current!, "alex").calendarLink).toBeUndefined()
    expect(localStorage.getItem(linkKey("alex"))).toBe(LINK)
  })
})

describe("the link stays with its owner", () => {
  const linked = () => ({ ...club(), people: club().people.map(p => p.id === "alex" ? { ...p, calendarLink: LINK } : p.id === "maya" ? { ...p, calendarLink: ICLOUD } : p) })

  it("the server sends each member only their own link, also while they view as someone else", () => {
    const forMaya = personalize(linked(), "maya")
    expect(person(forMaya, "maya").calendarLink).toBe(ICLOUD)
    expect(JSON.stringify(forMaya)).not.toContain("private-x")
    const alexAsMaya = personalize(linked(), "maya", "alex")
    expect(alexAsMaya.viewerId).toBe("maya")
    expect(person(alexAsMaya, "alex").calendarLink).toBe(LINK)
    expect(JSON.stringify(alexAsMaya)).not.toContain("icloud")
  })

  it("the interaction log and the study export never carry it", () => {
    const before = club()
    const action = { type: "saveCalendarLink" as const, personId: "alex", link: LINK }
    const after = reducer(before, action)
    const log = appendLog([], before, after, action, 1_000)
    expect(JSON.stringify(log)).not.toContain("private-x")
    expect(log[0].payload).toEqual({ personId: "alex", linked: true })
    const out = JSON.stringify(buildExport(linked(), log, 5_000, { attempts: [] }, { sessions: [], seqCleared: 0 }))
    expect(out).not.toContain("private-x")
    expect(out).not.toContain("icloud")
  })
})

describe("Start here", () => {
  it("lists the club-wide steps in order, then optional My preferences regardless of a stored calendar", () => {
    const s = club()
    const steps = setupSteps(s, person(s, "alex"), true)
    expect(steps.map(x => x.id)).toEqual(["club", "people", "permissions", "workflow", "reminders", "me"])
    expect(steps.at(-1)).toMatchObject({ personal: true, done: false, pill: "" })
    const connected = { ...person(s, "alex"), calendarLink: LINK }
    expect(setupSteps(s, connected, true).at(-1)).toEqual(steps.at(-1))
    expect(setupSteps(s, person(s, "alex"), false).map(x => x.id)).not.toContain("workflow")
    const blank = { ...s, org: { ...s.org, mission: " " } }
    expect(setupSteps(blank, person(s, "alex"), true)[0].done).toBe(false)
  })

  it("opens a step's tab, gives the next step to do the primary button, and has no Where did it go or New officers", () => {
    const opened: SettingsTab[] = []
    const initial = club()
    initial.org = { ...initial.org, mission: "" }
    render(<MemoryRouter><StoreProvider initial={initial}><SettingsNavContext.Provider value={tab => opened.push(tab)}><StartHere /></SettingsNavContext.Provider></StoreProvider></MemoryRouter>)
    const page = screen.getByTestId("start-here")
    expect(within(page).getByRole("progressbar").getAttribute("aria-valuemax")).toBe("5")
    const me = screen.getByTestId("start-me")
    expect(me.getAttribute("data-done")).toBe("false")
    expect(within(me).getByText("Just you")).toBeTruthy()
    const primary = page.querySelectorAll(".btn-primary")
    expect(primary).toHaveLength(1)
    expect(primary[0]).toBe(within(screen.getByTestId("start-club")).getByRole("button", { name: "Open Club profile" }))
    fireEvent.click(within(me).getByRole("button", { name: "Open My preferences" }))
    fireEvent.click(within(screen.getByTestId("start-club")).getByRole("button", { name: "Open Club profile" }))
    expect(opened).toEqual(["me", "club"])
    expect(page.textContent).not.toMatch(/Where did it go|Also here|New officers/)
  })
})
