import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { HashRouter } from "react-router-dom"
import App from "../App"
import { StoreProvider } from "../data/store"
import { seedDemo } from "../data/seed"
import type { DemoState } from "../data/types"

/**
 * Playbook design A (Juanxi, 2026-12-02): a question opens to one line per answer; clicking an answer shows it in the shared
 * Details panel, a second click (or collapsing the question) closes it, and a delete there can be undone. Fictional v2 demo.
 */
vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} })
beforeEach(() => { window.localStorage.clear(); window.sessionStorage.clear() })
afterEach(() => { cleanup(); vi.restoreAllMocks(); window.sessionStorage.clear() })

const as = (s: DemoState, viewerId: string): DemoState => ({ ...s, viewerId })
async function open(s: DemoState) {
  window.location.hash = "#/playbook"
  render(<StoreProvider initial={s}><HashRouter><App /></HashRouter></StoreProvider>)
  expect(await screen.findByRole("heading", { level: 1, name: "Playbook" })).toBeTruthy()
}
const row = (id: string) => screen.getAllByTestId("pb-question").find(li => li.dataset.questionId === id)!
const answer = (id: string) => screen.getAllByTestId("pb-answer").find(b => b.dataset.answerId === id)!
const expand = (id: string) => { const btn = within(row(id)).getByRole("button", { expanded: false }); fireEvent.click(btn) }

describe("Playbook answers in Details", () => {
  it("clicking an answer shows it in Details; clicking it again or collapsing the question closes Details", async () => {
    await open(seedDemo(undefined, "v2"))
    expand("pq-1")
    fireEvent.click(answer("pa-3"))
    const detail = await screen.findByTestId("pb-detail")
    expect(within(detail).getByTestId("pb-detail-text").textContent).toContain("Send every vendor quote in one go.")
    expect(answer("pa-3").getAttribute("aria-pressed")).toBe("true")
    fireEvent.click(answer("pa-3"))
    expect(screen.queryByTestId("pb-detail")).toBeNull()
    expect(answer("pa-3").getAttribute("aria-pressed")).toBe("false")
    fireEvent.click(answer("pa-3"))
    expect(await screen.findByTestId("pb-detail")).toBeTruthy()
    fireEvent.click(within(row("pq-1")).getByRole("button", { expanded: true }))
    expect(screen.queryByTestId("pb-detail")).toBeNull()
  })

  it("the president deletes a tip in Details and Undo brings it back", async () => {
    await open(seedDemo(undefined, "v2"))
    expand("pq-1")
    fireEvent.click(answer("pa-3"))
    const detail = await screen.findByTestId("pb-detail")
    fireEvent.click(within(detail).getByTestId("pb-delete"))
    fireEvent.click(within(detail).getByTestId("pb-delete-yes"))
    expect((await screen.findByTestId("pb-deleted")).textContent).toContain("Tip deleted.")
    expect(screen.queryAllByTestId("pb-answer").some(b => b.dataset.answerId === "pa-3")).toBe(false)
    fireEvent.click(screen.getByTestId("pb-undo-delete"))
    expect(answer("pa-3")).toBeTruthy()
  })

  it("an officer reports a tip once and sees that they reported it", async () => {
    await open(as(seedDemo(undefined, "v2"), "sam"))
    expand("pq-1")
    fireEvent.click(answer("pa-3"))
    const detail = await screen.findByTestId("pb-detail")
    expect(within(detail).queryByTestId("pb-delete")).toBeNull()
    fireEvent.click(within(detail).getByTestId("pb-report"))
    fireEvent.click(within(detail).getByLabelText("Not true"))
    fireEvent.click(within(detail).getByTestId("pb-report-send"))
    expect(await within(detail).findByTestId("pb-my-report")).toBeTruthy()
    expect(within(detail).queryByTestId("pb-report")).toBeNull()
  })
})
