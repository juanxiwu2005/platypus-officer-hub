// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, render } from "@testing-library/react"
import { SAVE_MESSAGES, STORAGE_KEY, StoreProvider, useStore } from "../data/store"
import { LEADS_ONLY_MESSAGE } from "../data/settings"
import { seedDemo } from "../data/seed"
import type { DemoState } from "../data/types"

/** trySave (Settings overhaul ④B, 2026-12-02): a refused save says whether it was permission, a field, or the browser. Fictional seed club. */
let api!: ReturnType<typeof useStore>
const Probe = () => { api = useStore(); return null }
const open = (state: DemoState = seedDemo("2026-10-22")) => render(<StoreProvider initial={state}><Probe /></StoreProvider>)
const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as DemoState | null
afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear() })

describe("trySave", () => {
  it("saves, persists before it shows, and logs the part's own action", () => {
    open()
    let result: ReturnType<typeof api.trySave> | undefined
    act(() => { result = api.trySave({ type: "saveClubProfile", profile: { name: "Fictional Builders" } }) })
    expect(result).toEqual({ ok: true })
    expect(api.state.org.name).toBe("Fictional Builders")
    expect(saved()?.org.name).toBe("Fictional Builders")
    expect(api.getLog().at(-1)).toMatchObject({ type: "saveClubProfile", applied: true })
  })
  it("says 'denied' with a sentence when the viewer may not change it, and changes nothing", () => {
    open({ ...seedDemo("2026-10-22"), viewerId: "maya" })
    const before = api.state
    let result: ReturnType<typeof api.trySave> | undefined
    act(() => { result = api.trySave({ type: "saveClubRules", rules: { taskDueDays: 7 } }) })
    expect(result).toEqual({ ok: false, reason: "denied", message: LEADS_ONLY_MESSAGE })
    expect(api.state).toBe(before)
  })
  it("says 'invalid' with the field's message, not a storage failure (S4)", () => {
    open()
    let result: ReturnType<typeof api.trySave> | undefined
    act(() => { result = api.trySave({ type: "saveDirectory", entries: [{ id: "maya", email: "maya@gmail.com" }] }) })
    expect(result).toEqual({ ok: false, reason: "invalid", message: "Maya Chen: use an example.org demo email." })
    // tryDispatch keeps its old answer for other callers: false for both kinds of failure.
    let old: boolean | undefined
    act(() => { old = api.tryDispatch({ type: "saveDirectory", entries: [{ id: "maya", email: "maya@gmail.com" }] }) })
    expect(old).toBe(false)
  })
  it("says 'storage' when the browser refuses the write, and keeps the on-screen data", () => {
    open()
    const before = api.state
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("full") })
    let result: ReturnType<typeof api.trySave> | undefined
    act(() => { result = api.trySave({ type: "saveClubRules", rules: { clubBufferBusinessDays: 5 } }) })
    expect(result).toEqual({ ok: false, reason: "storage", message: SAVE_MESSAGES.storage })
    expect(api.state).toBe(before)
  })
  it("says 'storage' with the other-tab message when another tab changed the saved data", () => {
    open()
    act(() => { api.trySave({ type: "saveClubProfile", profile: { name: "First Save" } }) })
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...saved(), today: "2026-10-23" }))
    let result: ReturnType<typeof api.trySave> | undefined
    act(() => { result = api.trySave({ type: "saveClubProfile", profile: { name: "Second Save" } }) })
    expect(result).toEqual({ ok: false, reason: "storage", message: SAVE_MESSAGES.otherTab })
  })
  it("treats saving the same values again as saved", () => {
    open()
    const name = api.state.org.name
    let result: ReturnType<typeof api.trySave> | undefined
    act(() => { result = api.trySave({ type: "saveAvailability", personId: api.state.viewerId, overrides: {} }) })
    expect(result).toEqual({ ok: true })
    act(() => { result = api.trySave({ type: "saveClubProfile", profile: { name } }) })
    expect(result).toEqual({ ok: true })
  })
})
