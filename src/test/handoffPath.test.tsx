import { afterEach, describe, expect, it, beforeEach } from "vitest"
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { Suspense, useEffect, useState, type ReactNode } from "react"
import { StoreProvider, useStore } from "../data/store"
import { RailProvider } from "../components/rail/RailContext"
import Handoff from "../pages/Handoff"
import Rules from "../pages/Rules"

/** Switches the viewer before the page mounts, the way "View as" does. */
function As({ viewerId, children }: { viewerId: string; children: ReactNode }) {
  const { state, dispatch } = useStore()
  const [ready, setReady] = useState(false)
  useEffect(() => { dispatch({ type: "setViewer", viewerId }) }, [dispatch, viewerId])
  useEffect(() => { if (state.viewerId === viewerId) setReady(true) }, [state.viewerId, viewerId])
  return ready ? <>{children}</> : null
}

function page(url = "/handoff", viewerId = "alex") {
  return render(<MemoryRouter initialEntries={[url]}><StoreProvider><RailProvider><main><Suspense fallback={null}>
    <As viewerId={viewerId}><Handoff /></As>
  </Suspense></main></RailProvider></StoreProvider></MemoryRouter>)
}
const settle = () => act(async () => { await new Promise(res => setTimeout(res, 50)) })

describe("Handoff option B: Team and My path", () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => cleanup())

  it("a lead opens on the team board, and My path shows their own five stations", async () => {
    page()
    await settle()
    expect(screen.getByTestId("role-handbooks")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Team" }).getAttribute("aria-pressed")).toBe("true")
    expect(screen.queryByTestId("my-path")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "My path" }))
    expect(await screen.findByTestId("my-path")).toBeTruthy()
    expect(screen.queryByTestId("role-handbooks")).toBeNull()
    expect(within(screen.getByTestId("path-stations")).getAllByRole("listitem")).toHaveLength(5)
    expect(screen.getByTestId("reading-list")).toBeTruthy()
  })

  it("someone who is not a lead opens on their own path, so the page is about them", async () => {
    page("/handoff", "maya")
    await settle()
    expect(await screen.findByTestId("my-path")).toBeTruthy()
    expect(screen.getByRole("button", { name: "My path" }).getAttribute("aria-pressed")).toBe("true")
    expect(screen.queryByRole("button", { name: "Learning progress" })).toBeNull()
  })

  it("marking a reading saves it to the viewer's own progress", async () => {
    page("/handoff?view=path", "maya")
    const button = await screen.findByRole("button", { name: /^Mark read: Event Registry/ })
    fireEvent.click(button)
    expect(screen.getByRole("button", { name: /^Mark read: Event Registry/ }).getAttribute("aria-pressed")).toBe("true")
    expect(within(screen.getByTestId("path-stations")).getByRole("button", { name: /^Reading: 1 of 6/ })).toBeTruthy()
  })

  it("the cards station opens a chapter deck, and Got it counts toward the station", async () => {
    page("/handoff?view=path&station=cards", "maya")
    fireEvent.click(await screen.findByTestId("chapter-c1"))
    const deck = await screen.findByRole("dialog")
    fireEvent.click(deck.querySelector(".lp-card")!)
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Got it" }))
    expect(within(screen.getByTestId("path-stations")).getByRole("button", { name: /^Rule cards: 1 of 75/ })).toBeTruthy()
  })

  it("the president can open everyone's learning progress from the team board", async () => {
    page()
    await settle()
    fireEvent.click(screen.getByRole("button", { name: "Learning progress" }))
    const table = await screen.findByTestId("team-learning")
    expect(within(table).getByRole("rowheader", { name: "Treasurer · Maya" })).toBeTruthy()
  })

  it("Rules links to the rule cards on the path", async () => {
    render(<MemoryRouter initialEntries={["/rules"]}><StoreProvider><RailProvider><main><Rules /></main></RailProvider></StoreProvider></MemoryRouter>)
    expect(screen.getByRole("link", { name: "Study cards" }).getAttribute("href")).toBe("/handoff?view=path&station=cards")
  })
})
