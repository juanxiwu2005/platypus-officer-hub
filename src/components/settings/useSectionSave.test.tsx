import { afterEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, renderHook } from "@testing-library/react"
import type { SaveResult } from "../../data/store"
import { rebaseDraft, useSectionSave } from "./useSectionSave"

// The one Settings save rule (docs/feedback-fix/SETTINGS_OVERHAUL_PLAN.md, "Saving"): debounce for text, at once for a choice,
// flush on unmount and pagehide, follow the saved value underneath, one Undo, and refusals apart from storage failures.
type Club = { name: string; mission: string }
const OK: SaveResult = { ok: true }

/** A tiny store: `save` writes into `stored` and the hook re-renders with it as `saved`. */
function setup(initial: Club, respond: (v: Club) => SaveResult = () => OK) {
  const store = { stored: initial }
  const save = vi.fn((v: Club) => { const r = respond(v); if (r.ok) store.stored = structuredClone(v); return r })
  const hook = renderHook(({ saved }: { saved: Club }) => useSectionSave({ saved, save }), { initialProps: { saved: store.stored } })
  const sync = () => hook.rerender({ saved: store.stored })
  return { store, save, hook, sync }
}

afterEach(() => { cleanup(); vi.useRealTimers() })

describe("useSectionSave", () => {
  it("waits 500 ms after typing, and saves a choice at once", () => {
    vi.useFakeTimers()
    const { save, hook, sync } = setup({ name: "Club", mission: "M" })
    act(() => hook.result.current.set(v => ({ ...v, name: "Club A" })))
    expect(hook.result.current.status.kind).toBe("pending")
    act(() => { vi.advanceTimersByTime(499) })
    expect(save).not.toHaveBeenCalled()
    act(() => { vi.advanceTimersByTime(1) })
    expect(save).toHaveBeenCalledWith({ name: "Club A", mission: "M" }, { name: "Club", mission: "M" })
    sync()
    expect(hook.result.current.status.kind).toBe("saved")
    act(() => hook.result.current.set(v => ({ ...v, mission: "N" }), true))
    expect(save).toHaveBeenLastCalledWith({ name: "Club A", mission: "N" }, { name: "Club A", mission: "M" })
  })

  it("flushes a pending save when the section unmounts", () => {
    vi.useFakeTimers()
    const { save, hook } = setup({ name: "Club", mission: "M" })
    act(() => hook.result.current.set(v => ({ ...v, name: "Typed then left" })))
    hook.unmount()
    expect(save).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenCalledWith({ name: "Typed then left", mission: "M" }, { name: "Club", mission: "M" })
    act(() => { vi.advanceTimersByTime(1000) })
    expect(save).toHaveBeenCalledTimes(1)
  })

  it("flushes a pending save on pagehide", () => {
    vi.useFakeTimers()
    const { save, hook } = setup({ name: "Club", mission: "M" })
    act(() => hook.result.current.set(v => ({ ...v, name: "Closing the tab" })))
    act(() => { window.dispatchEvent(new Event("pagehide")) })
    expect(save).toHaveBeenCalledWith({ name: "Closing the tab", mission: "M" }, { name: "Club", mission: "M" })
    expect(hook.result.current.status.kind).toBe("saved")
  })

  it("follows the saved value underneath: all of it when nothing is unsaved, only the other fields while typing", () => {
    vi.useFakeTimers()
    const { store, save, hook, sync } = setup({ name: "Club", mission: "M" })
    store.stored = { name: "Renamed elsewhere", mission: "M" }; sync()
    expect(hook.result.current.value).toEqual({ name: "Renamed elsewhere", mission: "M" })
    act(() => hook.result.current.set(v => ({ ...v, mission: "Typing here" })))
    store.stored = { name: "Renamed again", mission: "M" }; sync()
    expect(hook.result.current.value).toEqual({ name: "Renamed again", mission: "Typing here" })
    act(() => { vi.advanceTimersByTime(500) })
    expect(save).toHaveBeenLastCalledWith({ name: "Renamed again", mission: "Typing here" }, { name: "Renamed again", mission: "M" })
  })

  it("does not replace what is being typed when its own save comes back tidied (a trimmed name)", () => {
    vi.useFakeTimers()
    const store = { stored: { name: "Club", mission: "M" } }
    const save = vi.fn((v: Club) => { store.stored = { ...v, name: v.name.trim() }; return OK })
    const hook = renderHook(({ saved }: { saved: Club }) => useSectionSave({ saved, save }), { initialProps: { saved: store.stored } })
    act(() => hook.result.current.set(v => ({ ...v, name: "Desert " })))
    act(() => { vi.advanceTimersByTime(500) })
    hook.rerender({ saved: store.stored })
    expect(hook.result.current.value.name).toBe("Desert ")
  })

  it("Undo saves the value before the last save and returns the draft to it", () => {
    const { store, hook, sync } = setup({ name: "Club", mission: "M" })
    act(() => hook.result.current.set(v => ({ ...v, name: "Club B" }), true))
    sync()
    const status = hook.result.current.status
    expect(status.kind).toBe("saved")
    act(() => { if (status.kind === "saved") status.undo() })
    sync()
    expect(store.stored).toEqual({ name: "Club", mission: "M" })
    expect(hook.result.current.value).toEqual({ name: "Club", mission: "M" })
    expect(hook.result.current.status.kind).toBe("idle")
  })

  it("a refused save keeps the draft and says why, without Retry; a storage failure keeps it and offers Retry", () => {
    let mode: "invalid" | "storage" | "ok" = "invalid"
    const { store, hook, sync } = setup({ name: "Club", mission: "M" }, () => mode === "ok" ? OK : { ok: false, reason: mode, message: mode === "invalid" ? "Enter a club name." : "Saving failed." })
    act(() => hook.result.current.set(v => ({ ...v, name: "" }), true))
    expect(hook.result.current.status).toEqual({ kind: "refused", message: "Enter a club name." })
    expect(hook.result.current.value.name).toBe("")
    // Something else changes underneath: the refused field keeps what was typed.
    store.stored = { name: "Club", mission: "Changed elsewhere" }; sync()
    expect(hook.result.current.value).toEqual({ name: "", mission: "Changed elsewhere" })
    mode = "storage"
    act(() => hook.result.current.set(v => ({ ...v, name: "Club C" }), true))
    const failed = hook.result.current.status
    expect(failed.kind).toBe("failed")
    expect(store.stored.name).toBe("Club")
    mode = "ok"
    act(() => { if (failed.kind === "failed") failed.retry() })
    expect(store.stored).toEqual({ name: "Club C", mission: "Changed elsewhere" })
    expect(hook.result.current.status.kind).toBe("saved")
  })

  it("rebaseDraft keeps edited fields and takes the others from the new saved value", () => {
    expect(rebaseDraft({ a: 1, b: 2 }, { a: 1, b: 1 }, { a: 5, b: 1 })).toEqual({ a: 5, b: 2 })
    expect(rebaseDraft("typed", "base", "saved")).toBe("typed")
  })

  it("waits for a shared save, preserves edits made during it, and shows refusal without discarding the draft", async () => {
    const initial = { name: "Fictional Club", mission: "Start here" }
    let answer: (result: SaveResult) => void = () => {}
    const save = vi.fn(() => new Promise<SaveResult>(resolve => { answer = resolve }))
    const hook = renderHook(({ saved }: { saved: Club }) => useSectionSave({ saved, save }), { initialProps: { saved: initial } })
    act(() => hook.result.current.set(v => ({ ...v, name: "First name" }), true))
    expect(hook.result.current.status.kind).toBe("pending")
    expect(hook.result.current.flush()).toBe(false)
    act(() => hook.result.current.set(v => ({ ...v, name: initial.name }), true))
    expect(save).toHaveBeenCalledTimes(1)
    hook.rerender({ saved: { name: "First name", mission: "Edited elsewhere" } })
    await act(async () => answer(OK))
    expect(save).toHaveBeenCalledTimes(2)
    expect(save).toHaveBeenLastCalledWith(
      { name: initial.name, mission: "Edited elsewhere" },
      { name: "First name", mission: "Edited elsewhere" },
    )
    await act(async () => answer({ ok: false, reason: "storage", message: "Server did not save" }))
    expect(hook.result.current.status.kind).toBe("failed")
    expect(hook.result.current.value).toEqual({ name: initial.name, mission: "Edited elsewhere" })
  })
})
