import { afterEach, describe, expect, it } from "vitest"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { presidentHandoffReviews } from "../data/presidentHandoff"
import { seedDemo } from "../data/seed"
import { appendLog, buildExport, loadState, reducer, StoreProvider, type Action } from "../data/store"
import { personalize } from "../server/core"
import StartHere from "../components/settings/StartHere"
import { SettingsNavContext } from "../components/settings/settingsNav"
import { act, as, handOver, oldSeason, readyToHandOver, withRecord } from "./handoverHelpers"

const plain = () => ({ ...seedDemo(), handoff: null, handoffRoles: [] })
const checkClub = (roundId: string, done = true): Action => ({ type: "tickPresidentHandoff", roundId, item: "club", done })

afterEach(() => {
  cleanup()
  localStorage.clear()
})

describe("post-handover checklist", () => {
  it("waits for a club round and keeps earlier round checkmarks on a same-day restart", () => {
    const officerOnly = handOver(plain(), "r-fin")
    expect(presidentHandoffReviews(officerOnly)).toEqual([])
    const staged = readyToHandOver(officerOnly, "r-pres", { kind: "new", name: "Casey Example" })
    expect(presidentHandoffReviews(staged)).toEqual([])
    const first = act(staged, { kind: "complete", roleId: "r-pres" })
    const id = first.handoff!.id
    expect(presidentHandoffReviews(first)).toEqual([{ roundId: id, completedOn: first.today, checked: [] }])
    expect(act(first, { kind: "complete", roleId: "r-pres" })).toBe(first)
    const checked = reducer(first, checkClub(id))
    expect(reducer(checked, checkClub(id))).toBe(checked)
    const later = readyToHandOver(checked, "r-pres", { kind: "new", name: "Riley Example" })
    expect(later.handoff!.id).not.toBe(id)
    expect(later.handoffHistory?.filter(h => h.season === id && h.completed)).toHaveLength(2)
    expect(presidentHandoffReviews(later)).toMatchObject([{ roundId: id, checked: ["club"] }])
    const next = act(later, { kind: "complete", roleId: "r-pres" })
    expect(presidentHandoffReviews(next)).toMatchObject([{ roundId: id, checked: ["club"] }, { roundId: later.handoff!.id, checked: [] }])
  })

  it("does not activate a partial full round when the Presidency changes early", () => {
    const full = handOver(oldSeason(plain()), "r-pres")
    expect(full.presidentHandoffReviews).toBeUndefined()
    const pending = full.handoffRoles.filter(h => h.outgoingId && !h.completed)
    expect(pending.length).toBeGreaterThan(0)
    let state = full
    for (const record of pending) state = handOver(state, record.roleId, { kind: "new", name: `Next ${record.roleId}` })
    expect(presidentHandoffReviews(state)).toMatchObject([{ roundId: full.handoff!.id, checked: [] }])
  })

  it("recognizes a legacy completed full round without transferring the presidency when the Presidency wasn't in its scope", () => {
    const former = oldSeason(plain())
    const legacy = withRecord({ ...former, handoff: { ...former.handoff!, roleIds: ["r-fin"] } }, "r-fin", { completed: true, completedOn: former.today })
    expect(presidentHandoffReviews(legacy)).toEqual([{ roundId: former.handoff!.id, completedOn: former.today, checked: [] }])
    expect(reducer(legacy, checkClub(former.handoff!.id)).presidentHandoffReviews).toMatchObject([{ checked: ["club"] }])
  })

  it("restricts writes and disclosure to the current President and keeps study action logs private", () => {
    const done = handOver(plain(), "r-pres")
    const old = as(done, "alex")
    const tick = checkClub(done.handoff!.id)
    const changed = reducer(done, tick)
    expect(reducer(old, tick)).toBe(old)
    expect(reducer(as(done, "maya"), tick).presidentHandoffReviews).toBe(done.presidentHandoffReviews)
    expect(reducer(done, checkClub("bad-round"))).toBe(done)
    expect(reducer(done, { ...tick, item: "unknown" } as unknown as Action)).toBe(done)
    expect(appendLog([], done, changed, tick, 1)).toEqual([])
    expect(personalize(changed, done.viewerId).presidentHandoffReviews).toMatchObject([{ checked: ["club"] }])
    expect(personalize(changed, "alex")).not.toHaveProperty("presidentHandoffReviews")
    expect(personalize(changed, done.viewerId, "maya")).not.toHaveProperty("presidentHandoffReviews")
    const exported = buildExport(as(changed, "maya"), [], 1000, { attempts: [] }, { sessions: [], seqCleared: 0 })
    expect(exported.state).not.toHaveProperty("presidentHandoffReviews")
  })

  it("uses the setup destinations and restores a private review after reload", () => {
    const done = handOver(plain(), "r-pres")
    const tabs: string[] = []
    render(<MemoryRouter><StoreProvider initial={done}><SettingsNavContext.Provider value={tab => tabs.push(tab)}><StartHere /></SettingsNavContext.Provider></StoreProvider></MemoryRouter>)
    const review = screen.getByTestId("president-handoff-review")
    const box = within(review).getByRole("checkbox", { name: "Review the club profile" })
    fireEvent.click(box)
    expect((box as HTMLInputElement).checked).toBe(true)
    expect(within(review).getByText(/1 of 6 reviewed/)).toBeTruthy()
    expect(presidentHandoffReviews(loadState())[0]?.checked).toEqual(["club"])
    fireEvent.click(within(review).getByRole("button", { name: "Open: Review the club profile" }))
    expect(tabs).toEqual(["club"])
    expect(within(review).getByRole("link", { name: "Open Handoff" }).getAttribute("href")).toBe("/handoff")
  })
})
