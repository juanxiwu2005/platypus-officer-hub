import { createElement, useEffect } from "react"
import { cleanup, render, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// Launch cleanup (2026-12-12): an imported constitution's full text lives only in the unfinished setup draft. Nothing writes a separate copy,
// finishing setup removes the draft and any copy kept before, and a draft abandoned for more than a week is deleted when setup opens again.
const db = vi.hoisted(() => ({
  saveJson: vi.fn(async () => true), deleteJson: vi.fn(async () => null), forgetConstitutionCopy: vi.fn(async () => null),
  loadJson: vi.fn(async (): Promise<{ savedAt: string; value: unknown } | null> => null),
}))
// Every other export of the browser database module is recorded too, so a new way of writing the text is caught.
const written = vi.hoisted(() => [] as unknown[])
vi.mock("../lib/localDocs", async original => {
  const real = await original<typeof import("../lib/localDocs")>()
  const recorded = Object.fromEntries(Object.entries(real).map(([name, value]) => [name, typeof value === "function" ? (...args: unknown[]) => { written.push(args); return (value as (...a: unknown[]) => unknown)(...args) } : value]))
  return { ...recorded, ...db }
})

import { StoreProvider } from "../data/store"
import { seedDemo } from "../data/seed"
import { OnboardingDraftProvider, useOnboardingDraft } from "../onboarding/draft"
import { bindDraft, runReading, stopReading } from "../onboarding/founder/constitution/useReading"

beforeEach(() => { for (const f of Object.values(db)) f.mockClear(); written.length = 0 })
afterEach(() => { cleanup(); stopReading() })

const TEXT = "Article IV. Officers. The President leads the club. The Treasurer keeps the budget and reports to the President."

describe("constitution text after import", () => {
  it("reading the document writes no separate copy of its text anywhere", async () => {
    bindDraft(() => undefined)
    await runReading({ fileName: "c.txt", text: TEXT, checksum: "sum-1" }, { aiEnabled: false })
    const calls = [...written, ...db.saveJson.mock.calls, ...db.deleteJson.mock.calls]
    expect(JSON.stringify(calls)).not.toContain("budget")
  })

  it("finishing setup deletes the draft and an older stored copy", async () => {
    let clear: (() => void) | null = null
    function Finish() { const d = useOnboardingDraft(); useEffect(() => { clear = d.clear }, [d.clear]); return null }
    render(createElement(StoreProvider, { initial: seedDemo("2026-10-22"), children: createElement(MemoryRouter, { initialEntries: ["/welcome/founder/team"], children: createElement(OnboardingDraftProvider, { children: createElement(Finish) }) }) }))
    await waitFor(() => expect(clear).not.toBeNull())
    clear!()
    // The draft's key is resolved asynchronously (per account on the server), so the delete follows a moment later.
    await waitFor(() => expect(db.deleteJson).toHaveBeenCalledWith("onboarding-draft"))
    expect(db.forgetConstitutionCopy).toHaveBeenCalledTimes(1)
  })

  it("deletes a setup draft older than a week instead of keeping its text, and keeps a recent one", async () => {
    const open = () => render(createElement(StoreProvider, { initial: seedDemo("2026-10-22"), children: createElement(MemoryRouter, { initialEntries: ["/welcome/founder/team"], children: createElement(OnboardingDraftProvider, { children: "ready" }) }) }))
    db.loadJson.mockResolvedValueOnce({ savedAt: new Date(Date.now() - 8 * 86_400_000).toISOString(), value: { tab: "other", doc: { fileName: "c.txt", text: TEXT, checksum: "x" } } })
    open()
    await waitFor(() => expect(db.deleteJson).toHaveBeenCalledWith("onboarding-draft"))
    cleanup(); db.deleteJson.mockClear()
    db.loadJson.mockResolvedValueOnce({ savedAt: new Date(Date.now() - 86_400_000).toISOString(), value: { tab: "other", doc: { fileName: "c.txt", text: TEXT, checksum: "x" } } })
    const view = open()
    await waitFor(() => expect(view.container.textContent).toBe("ready"))
    expect(db.deleteJson).not.toHaveBeenCalled()
  })
})
