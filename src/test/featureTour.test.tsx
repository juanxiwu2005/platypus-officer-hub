import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { Link, MemoryRouter, Route, Routes, useLocation } from "react-router-dom"
import { FeatureTour } from "../components/tour/FeatureTour"
import { TourButton } from "../components/tour/TourButton"
import { OPEN_TOUR_EVENT, TOUR_SEEN_KEY, markTourSeen, openTour, shouldAutoOpenTour, tourRequested } from "../components/tour/tourState"
import { TOUR_SLIDES } from "../components/tour/tourSlides"
import { PAGES } from "../routes"

/**
 * The feature tour (docs: the tour contract): a short animated introduction to every feature of Platypus. It opens once per
 * browser on a first visit (never in unit tests or automated browsers), on `?tour=1`, and from "Take the tour" in the side navigation.
 */
vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} })
beforeEach(() => { window.localStorage.clear(); window.sessionStorage.clear() })
afterEach(() => { cleanup(); vi.restoreAllMocks(); window.localStorage.clear() })

const EXPECTED_IDS = ["welcome", "reminders", "events", "tasks", "team", "playbook", "handoff", "ask", "settings", "done"]
const EXPECTED_PATHS: Record<string, string | undefined> = {
  welcome: undefined, reminders: "/", events: "/events", tasks: "/tasks", team: "/team", playbook: "/playbook",
  handoff: "/handoff", ask: undefined, settings: "/settings", done: undefined,
}
const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length

/** Shows where the router is, so a test can see the tour navigate or drop `?tour=1`. */
function Where() {
  const { pathname, search } = useLocation()
  return <p data-testid="where">{`${pathname}${search}`}</p>
}
function renderTour(entry = "/", extra?: ReactNode) {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Where />
      {extra}
      <Routes>
        <Route path="*" element={<p>page</p>} />
      </Routes>
      <FeatureTour />
    </MemoryRouter>,
  )
}
const tour = () => screen.queryByTestId("feature-tour")
const slideId = () => screen.getByTestId("tour-slide").getAttribute("data-slide")
const progress = () => screen.getByTestId("tour-progress").textContent?.trim()
const where = () => screen.getByTestId("where").textContent
const open = () => act(() => { openTour() })
const seen = () => window.localStorage.getItem(TOUR_SEEN_KEY) === "1"

describe("tourState", () => {
  it("shouldAutoOpenTour opens only for an unseen tour in a person's browser outside tests", () => {
    const rows: [boolean, boolean, string | undefined, boolean][] = [
      [false, false, "development", true],
      [false, false, "production", true],
      [false, false, undefined, true],
      [true, false, "production", false],
      [false, true, "production", false],
      [false, false, "test", false],
      [true, true, "test", false],
      [true, true, "production", false],
      [false, true, "test", false],
      [true, false, "test", false],
    ]
    for (const [seen, webdriver, mode, expected] of rows) expect(shouldAutoOpenTour({ seen, webdriver, mode }), JSON.stringify({ seen, webdriver, mode })).toBe(expected)
  })

  it("tourRequested is true when any search string has tour=1", () => {
    expect(tourRequested("?tour=1")).toBe(true)
    expect(tourRequested("?a=b&tour=1")).toBe(true)
    expect(tourRequested("", "?tour=1")).toBe(true)
    expect(tourRequested(undefined, "?x=1&tour=1")).toBe(true)
    expect(tourRequested("tour=1")).toBe(true)
    expect(tourRequested()).toBe(false)
    expect(tourRequested("")).toBe(false)
    expect(tourRequested(undefined)).toBe(false)
    expect(tourRequested("?tour=0")).toBe(false)
    expect(tourRequested("?view=budget", "?node=a")).toBe(false)
  })

  it("hasSeenTour reads the seen flag that markTourSeen writes to localStorage", async () => {
    expect(TOUR_SEEN_KEY).toBe("platypus.v1.tour.seen")
    // A fresh copy of the module: markTourSeen also keeps an in-memory copy for the rest of the page's life.
    vi.resetModules()
    const fresh = await import("../components/tour/tourState")
    expect(fresh.hasSeenTour()).toBe(false)
    window.localStorage.setItem(TOUR_SEEN_KEY, "1")
    expect(fresh.hasSeenTour()).toBe(true)
    window.localStorage.setItem(TOUR_SEEN_KEY, "0")
    expect(fresh.hasSeenTour()).toBe(false)
    window.localStorage.clear()
    fresh.markTourSeen()
    expect(window.localStorage.getItem(TOUR_SEEN_KEY)).toBe("1")
    expect(fresh.hasSeenTour()).toBe(true)
  })

  it("remembers the tour in memory when storage is blocked", async () => {
    vi.resetModules()
    const fresh = await import("../components/tour/tourState")
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked") })
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked") })
    expect(() => fresh.hasSeenTour()).not.toThrow()
    expect(fresh.hasSeenTour()).toBe(false)
    expect(() => fresh.markTourSeen()).not.toThrow()
    expect(fresh.hasSeenTour()).toBe(true)
  })

  it("openTour dispatches the open event on window", () => {
    const heard = vi.fn()
    window.addEventListener(OPEN_TOUR_EVENT, heard)
    openTour()
    window.removeEventListener(OPEN_TOUR_EVENT, heard)
    expect(heard).toHaveBeenCalledTimes(1)
  })
})

describe("the slides", () => {
  it("come in the contract's order", () => {
    expect(TOUR_SLIDES.map(s => s.id)).toEqual(EXPECTED_IDS)
  })

  it("link to the contract's pages", () => {
    for (const s of TOUR_SLIDES) expect(s.path, s.id).toBe(EXPECTED_PATHS[s.id])
  })

  it("cover every page in the side navigation, so a new page cannot be forgotten", () => {
    const navPages = PAGES.filter(p => p.group === "main" || p.group === "footer")
    expect(navPages.length).toBeGreaterThan(0)
    for (const p of navPages) expect(TOUR_SLIDES.some(s => s.path === p.path), `no slide for ${p.label} (${p.path})`).toBe(true)
  })

  it("stay short: a body of at most 25 words and 2 to 4 short points", () => {
    for (const s of TOUR_SLIDES) {
      expect(s.title.trim().length, s.id).toBeGreaterThan(0)
      expect(words(s.body), `${s.id} body`).toBeLessThanOrEqual(25)
      expect(s.points.length, `${s.id} points`).toBeGreaterThanOrEqual(2)
      expect(s.points.length, `${s.id} points`).toBeLessThanOrEqual(4)
      for (const p of s.points) expect(words(p), `${s.id}: ${p}`).toBeLessThanOrEqual(8)
    }
  })
})

describe("FeatureTour", () => {
  it("renders nothing by default in test mode", () => {
    renderTour()
    expect(tour()).toBeNull()
    expect(document.querySelector(".tour-scrim")).toBeNull()
  })

  it("stays closed in test mode even for someone who has never seen it", async () => {
    vi.resetModules()
    const state = await import("../components/tour/tourState")
    const { FeatureTour: FreshTour } = await import("../components/tour/FeatureTour")
    expect(state.hasSeenTour()).toBe(false)
    render(<MemoryRouter initialEntries={["/team"]}><FreshTour /></MemoryRouter>)
    expect(tour()).toBeNull()
  })

  it("opens on openTour() as a modal dialog on the first slide", () => {
    renderTour()
    open()
    const dialog = tour()!
    expect(dialog).toBeTruthy()
    expect(dialog.getAttribute("role")).toBe("dialog")
    expect(dialog.getAttribute("aria-modal")).toBe("true")
    expect(dialog.getAttribute("data-step")).toBe("0")
    const labelledBy = dialog.getAttribute("aria-labelledby")!
    expect(document.getElementById(labelledBy)?.textContent).toBe(TOUR_SLIDES[0].title)
    expect(document.querySelector(".tour-scrim")).toBeTruthy()
    expect(slideId()).toBe("welcome")
    expect(progress()).toBe(`1 of ${TOUR_SLIDES.length}`)
    expect(progress()).toBe("1 of 10")
    expect(screen.getByTestId("tour-art").getAttribute("aria-hidden")).toBe("true")
  })

  it("shows the slide's title, body and points", () => {
    renderTour()
    open()
    const slide = screen.getByTestId("tour-slide")
    const s = TOUR_SLIDES[0]
    expect(slide.querySelector("h2")?.textContent).toBe(s.title)
    expect(slide.textContent).toContain(s.body)
    const items = [...slide.querySelectorAll("li")].map(li => li.textContent?.trim())
    expect(items).toEqual(s.points)
  })

  it("Next and Back move between slides, and Back is disabled on the first", () => {
    renderTour()
    open()
    const back = () => screen.getByTestId("tour-back") as HTMLButtonElement
    expect(back().textContent).toContain("Back")
    expect(back().disabled).toBe(true)
    expect(screen.getByTestId("tour-next").textContent).toContain("Next")
    fireEvent.click(screen.getByTestId("tour-next"))
    expect(slideId()).toBe("reminders")
    expect(progress()).toBe("2 of 10")
    expect(tour()!.getAttribute("data-step")).toBe("1")
    expect(back().disabled).toBe(false)
    fireEvent.click(screen.getByTestId("tour-next"))
    expect(slideId()).toBe("events")
    fireEvent.click(back())
    expect(slideId()).toBe("reminders")
    fireEvent.click(back())
    expect(slideId()).toBe("welcome")
    expect(back().disabled).toBe(true)
  })

  it("has one dot per slide that jumps to it and marks the current step", () => {
    renderTour()
    open()
    for (const s of TOUR_SLIDES) {
      const dot = screen.getByTestId(`tour-dot-${s.id}`)
      expect(dot.tagName).toBe("BUTTON")
      expect(dot.getAttribute("aria-label")).toBe(`Go to ${s.title}`)
    }
    expect(screen.getByTestId("tour-dot-welcome").getAttribute("aria-current")).toBe("step")
    fireEvent.click(screen.getByTestId("tour-dot-playbook"))
    expect(slideId()).toBe("playbook")
    expect(progress()).toBe("6 of 10")
    expect(screen.getByTestId("tour-dot-playbook").getAttribute("aria-current")).toBe("step")
    expect(screen.getByTestId("tour-dot-welcome").getAttribute("aria-current")).toBeNull()
  })

  it("ends with Get started and no Skip on the last slide, which closes and marks the tour seen", () => {
    renderTour()
    open()
    expect(screen.getByTestId("tour-skip").textContent).toContain("Skip tour")
    fireEvent.click(screen.getByTestId("tour-dot-done"))
    expect(slideId()).toBe("done")
    expect(progress()).toBe("10 of 10")
    expect(screen.getByTestId("tour-next").textContent).toContain("Get started")
    expect(screen.queryByTestId("tour-skip")).toBeNull()
    expect(seen()).toBe(false)
    fireEvent.click(screen.getByTestId("tour-next"))
    expect(tour()).toBeNull()
    expect(seen()).toBe(true)
  })

  it("Escape closes it and marks it seen", () => {
    renderTour()
    open()
    fireEvent.keyDown(tour()!, { key: "Escape" })
    expect(tour()).toBeNull()
    expect(seen()).toBe(true)
  })

  it("Skip closes it and marks it seen", () => {
    renderTour()
    open()
    fireEvent.click(screen.getByTestId("tour-skip"))
    expect(tour()).toBeNull()
    expect(seen()).toBe(true)
  })

  it("the close button closes it and marks it seen", () => {
    renderTour()
    open()
    const close = screen.getByTestId("tour-close")
    expect(close.getAttribute("aria-label")).toBe("Close tour")
    fireEvent.click(close)
    expect(tour()).toBeNull()
    expect(seen()).toBe(true)
  })

  it("clicking the scrim does not close it", () => {
    renderTour()
    open()
    fireEvent.click(document.querySelector(".tour-scrim")!)
    expect(tour()).toBeTruthy()
  })

  it("ArrowRight and ArrowLeft move between slides", () => {
    renderTour()
    open()
    fireEvent.keyDown(tour()!, { key: "ArrowRight" })
    expect(slideId()).toBe("reminders")
    fireEvent.keyDown(tour()!, { key: "ArrowRight" })
    expect(slideId()).toBe("events")
    fireEvent.keyDown(tour()!, { key: "ArrowLeft" })
    expect(slideId()).toBe("reminders")
  })

  it("returns focus to what was focused before it opened", () => {
    renderTour("/", <button type="button">Before</button>)
    const before = screen.getByRole("button", { name: "Before" })
    before.focus()
    expect(document.activeElement).toBe(before)
    open()
    expect(tour()!.contains(document.activeElement)).toBe(true)
    fireEvent.keyDown(tour()!, { key: "Escape" })
    expect(document.activeElement).toBe(before)
  })

  it("reopens from the first slide after it was closed part way", () => {
    renderTour()
    open()
    fireEvent.click(screen.getByTestId("tour-dot-team"))
    fireEvent.click(screen.getByTestId("tour-close"))
    open()
    expect(slideId()).toBe("welcome")
  })

  it("opens on ?tour=1 and closing removes the parameter but keeps the page", () => {
    renderTour("/team?tour=1")
    expect(tour()).toBeTruthy()
    expect(slideId()).toBe("welcome")
    fireEvent.click(screen.getByTestId("tour-skip"))
    expect(tour()).toBeNull()
    expect(where()).toBe("/team")
    expect(seen()).toBe(true)
  })

  it("opens on ?tour=1 even after it was seen", () => {
    markTourSeen()
    renderTour("/?tour=1")
    expect(tour()).toBeTruthy()
    fireEvent.keyDown(tour()!, { key: "Escape" })
    expect(where()).toBe("/")
  })

  it("opens when a later navigation adds ?tour=1", () => {
    renderTour("/", <Link to="/events?tour=1">Replay link</Link>)
    expect(tour()).toBeNull()
    fireEvent.click(screen.getByText("Replay link"))
    expect(tour()).toBeTruthy()
    expect(slideId()).toBe("welcome")
  })

  it("Open this page on the Team slide closes the tour and goes to /team", () => {
    renderTour("/")
    open()
    fireEvent.click(screen.getByTestId("tour-dot-team"))
    const go = screen.getByTestId("tour-open-page")
    expect(go.textContent).toContain(TOUR_SLIDES.find(s => s.id === "team")!.pathLabel ?? "Open this page")
    fireEvent.click(go)
    expect(tour()).toBeNull()
    expect(where()).toBe("/team")
    expect(seen()).toBe(true)
  })

  it("offers Open this page only on slides with a page", () => {
    renderTour()
    open()
    for (const s of TOUR_SLIDES) {
      fireEvent.click(screen.getByTestId(`tour-dot-${s.id}`))
      expect(!!screen.queryByTestId("tour-open-page"), s.id).toBe(!!s.path)
    }
  })
})

describe("TourButton", () => {
  it("is a plain Take the tour button that loads nothing until the tour is wanted", () => {
    render(<MemoryRouter initialEntries={["/"]}><TourButton /></MemoryRouter>)
    const button = screen.getByTestId("tour-replay")
    expect(button.tagName).toBe("BUTTON")
    expect(button.getAttribute("type")).toBe("button")
    expect(button.textContent).toContain("Take the tour")
    expect(tour()).toBeNull()
  })
  it("loads the tour on a press and opens it from the first slide", async () => {
    render(<MemoryRouter initialEntries={["/"]}><TourButton /></MemoryRouter>)
    act(() => { fireEvent.click(screen.getByTestId("tour-replay")) })
    expect(await screen.findByTestId("feature-tour")).toBeTruthy()
    expect(slideId()).toBe("welcome")
  })
  it("reopens the loaded tour from the first slide on a later press", async () => {
    render(<MemoryRouter initialEntries={["/"]}><TourButton /></MemoryRouter>)
    act(() => { fireEvent.click(screen.getByTestId("tour-replay")) })
    await screen.findByTestId("feature-tour")
    act(() => { fireEvent.click(screen.getByTestId("tour-next")) })
    act(() => { fireEvent.click(screen.getByTestId("tour-close")) })
    expect(tour()).toBeNull()
    act(() => { fireEvent.click(screen.getByTestId("tour-replay")) })
    expect(tour()).toBeTruthy()
    expect(slideId()).toBe("welcome")
  })
  it("loads and opens the tour for a link with ?tour=1 after the # (the app's HashRouter)", async () => {
    window.history.replaceState(null, "", "/#/team?tour=1")
    try {
      render(<MemoryRouter initialEntries={["/team?tour=1"]}><TourButton /></MemoryRouter>)
      expect(await screen.findByTestId("feature-tour")).toBeTruthy()
    } finally { window.history.replaceState(null, "", "/") }
  })
  it("loads and opens the tour for a link with ?tour=1 before the #", async () => {
    window.history.replaceState(null, "", "/?tour=1#/")
    try {
      render(<MemoryRouter initialEntries={["/"]}><TourButton /></MemoryRouter>)
      expect(await screen.findByTestId("feature-tour")).toBeTruthy()
    } finally { window.history.replaceState(null, "", "/") }
  })
})
