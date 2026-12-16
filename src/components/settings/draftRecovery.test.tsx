import type { ReactNode } from "react"
import { act, cleanup, renderHook } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { SaveResult } from "../../data/store"
import { clearSettingsDrafts, discardForeignSettingsDrafts, SETTINGS_DRAFTS_KEY, SettingsDraftRecovery, tabSettingsDrafts } from "./draftRecovery"
import { useSectionSave } from "./useSectionSave"

const identity = { accountId: "fictional-account", clubId: "fictional-club", personId: "fictional-seat" }
const saved = { name: "Club", mission: "Initial mission" }
const blocked: SaveResult = { ok: false, reason: "storage", message: "Network unavailable" }
const accepted: SaveResult = { ok: true }
type Form = typeof saved

afterEach(() => { cleanup(); clearSettingsDrafts(); vi.useRealTimers() })

function mount(scope: ReturnType<typeof tabSettingsDrafts> | null, write: (next: Form, before: Form) => SaveResult | Promise<SaveResult>, first = saved) {
  const wrapper = ({ children }: { children: ReactNode }) => <SettingsDraftRecovery.Provider value={scope}>{children}</SettingsDraftRecovery.Provider>
  return renderHook(({ values }) => useSectionSave({ saved: values, save: write, recoveryKey: "club-profile" }), { initialProps: { values: first }, wrapper })
}

describe("same-tab Settings draft recovery", () => {
  it("keeps a failed edit across remount and rebases on the current club without replaying the edit", async () => {
    const beforeReload = tabSettingsDrafts(identity, () => true)
    const failedSave = vi.fn(async () => blocked)
    const old = mount(beforeReload, failedSave)
    await act(async () => old.result.current.set({ ...saved, name: "Keep my draft" }, true))
    expect(old.result.current.status.kind).toBe("failed")
    old.unmount()

    const afterReload = tabSettingsDrafts(identity, () => true)
    const write = vi.fn(async () => accepted)
    const updated = { ...saved, mission: "New mission from another officer" }
    const recovered = mount(afterReload, write, updated)
    expect(recovered.result.current.value).toEqual({ name: "Keep my draft", mission: updated.mission })
    expect(recovered.result.current.status.kind).toBe("recovered")
    act(() => { expect(recovered.result.current.flush()).toBe(true) })
    expect(write).not.toHaveBeenCalled()
    const status = recovered.result.current.status
    await act(async () => { if (status.kind === "recovered") status.save() })
    expect(write).toHaveBeenCalledExactlyOnceWith({ name: "Keep my draft", mission: updated.mission }, updated)
    expect(recovered.result.current.status.kind).toBe("saved")
    expect(afterReload.read("club-profile")).toBeNull()
  })

  it("permits dismissing a recovered draft without modifying the club", async () => {
    const scoped = tabSettingsDrafts(identity, () => true)
    scoped.stage("club-profile", saved, { ...saved, name: "Draft from before reload" })
    const write = vi.fn(() => accepted)
    const recovered = mount(scoped, write)
    vi.useFakeTimers()
    act(() => recovered.result.current.set({ ...saved, name: "Edited after recovery" }, true))
    act(() => { vi.advanceTimersByTime(2_000) })
    expect(write).not.toHaveBeenCalled()
    const status = recovered.result.current.status
    act(() => { if (status.kind === "recovered") status.discard() })
    expect(recovered.result.current.value).toEqual(saved)
    expect(recovered.result.current.status.kind).toBe("idle")
    expect(scoped.read("club-profile")).toBeNull()
  })

  it("does not let an older acknowledgement clear a more recent draft created on a remounted form", async () => {
    const scope = tabSettingsDrafts(identity, () => true)
    let finish: (response: SaveResult) => void = () => {}
    const first = mount(scope, () => new Promise(resolve => { finish = resolve }))
    act(() => first.result.current.set({ ...saved, name: "Saving from prior form" }, true))
    first.unmount()
    const second = mount(scope, () => blocked)
    act(() => second.result.current.set({ ...saved, name: "Newer local edit" }))
    await act(async () => finish(accepted))
    expect(scope.read<Form>("club-profile")?.value.name).toBe("Newer local edit")
    expect(second.result.current.status.kind).toBe("recovered")
  })

  it("preserves a second edit without sending it when the prior acknowledgement arrives after unmount", async () => {
    const scope = tabSettingsDrafts(identity, () => true)
    let finish: (response: SaveResult) => void = () => {}
    const write = vi.fn(() => new Promise<SaveResult>(resolve => { finish = resolve }))
    const form = mount(scope, write)
    const first = { ...saved, mission: "First edit" }
    act(() => form.result.current.set(first, true))
    act(() => form.result.current.set({ ...first, mission: "Second edit kept locally" }, true))
    form.unmount()
    await act(async () => finish(accepted))
    expect(write).toHaveBeenCalledTimes(1)
    expect(mount(scope, write, first).result.current.value.mission).toBe("Second edit kept locally")
  })

  it("keeps the later intent when a pending save is acknowledged just before the refreshed snapshot", () => {
    const scope = tabSettingsDrafts(identity, () => true)
    const first = mount(scope, () => new Promise(() => {}))
    const sent = { ...saved, name: "Intermediate name" }
    act(() => first.result.current.set(sent, true))
    act(() => first.result.current.set(saved, true))
    first.unmount()
    const write = vi.fn(() => accepted)
    const second = mount(tabSettingsDrafts(identity, () => true), write, sent)
    expect(second.result.current.value).toEqual(saved)
    expect(second.result.current.status.kind).toBe("recovered")
    expect(write).not.toHaveBeenCalled()
  })

  it("ignores saved storage for an unrelated account, club, seat, form or browser demo", () => {
    const scope = tabSettingsDrafts(identity, () => true)
    scope.stage("club-profile", saved, { ...saved, name: "Original officer draft" })
    expect(tabSettingsDrafts({ ...identity, accountId: "other" }, () => true).read("club-profile")).toBeNull()
    expect(tabSettingsDrafts({ ...identity, clubId: "other" }, () => true).read("club-profile")).toBeNull()
    expect(tabSettingsDrafts({ ...identity, personId: "other" }, () => true).read("club-profile")).toBeNull()
    expect(scope.read("about-me")).toBeNull()
    expect(mount(null, () => accepted).result.current.value).toEqual(saved)
    discardForeignSettingsDrafts({ ...identity, accountId: "other" })
    expect(sessionStorage.getItem(SETTINGS_DRAFTS_KEY)).toBeNull()
  })

  it("cannot replay an edit on unmount after the acting account or membership changes", () => {
    let current = true
    const scope = tabSettingsDrafts(identity, () => current)
    const write = vi.fn(() => accepted)
    const old = mount(scope, write)
    act(() => old.result.current.set({ ...saved, name: "Old account edit" }))
    current = false
    clearSettingsDrafts()
    old.unmount()
    expect(write).not.toHaveBeenCalled()
    expect(scope.stage("club-profile", saved, saved)).toBeNull()
    expect(sessionStorage.getItem(SETTINGS_DRAFTS_KEY)).toBeNull()
  })
})
