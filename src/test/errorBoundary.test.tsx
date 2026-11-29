import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import { ErrorBoundary, clearSavedDemo } from "../main"
import { RELOAD_WINDOW_MS, errorLine, isChunkLoadError, reloadOnceForNewVersion } from "../lib/chunkReload"

/** Audit §5.3: a render error used to leave a white page, and damaged saved data repeated it on every reload. */
function Boom(): never { throw new Error("broken node") }

describe("error boundary", () => {
  beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}))
  afterEach(() => vi.restoreAllMocks())

  it("renders the children when nothing goes wrong", () => {
    render(<ErrorBoundary><p>All fine</p></ErrorBoundary>)
    expect(screen.getByText("All fine")).toBeTruthy()
  })

  it("explains the failure and offers a reload and a reset instead of a white page", () => {
    render(<ErrorBoundary><Boom /></ErrorBoundary>)
    expect(screen.getByTestId("app-error").textContent).toMatch(/Reload first/)
    expect(screen.getByRole("button", { name: "Reload" })).toBeTruthy()
    expect(screen.getByRole("button", { name: "Reset demo data" })).toBeTruthy()
  })
})

describe("clearSavedDemo", () => {
  it("removes every saved key without going through the store, and leaves other sites alone", () => {
    window.localStorage.setItem("platypus.v1.demo", "{broken")
    window.localStorage.setItem("platypus.v1.chat", "[]")
    window.localStorage.setItem("platypus.v1.railOpen", "1")
    window.localStorage.setItem("somebody.else", "keep")
    clearSavedDemo()
    expect(Object.keys(window.localStorage).filter(k => k.startsWith("platypus."))).toEqual([])
    expect(window.localStorage.getItem("somebody.else")).toBe("keep")
  })
})

describe("a page's code file from an older deploy", () => {
  beforeEach(() => { cleanup(); window.sessionStorage.clear() })

  it("recognises the browsers' failed-import errors and nothing else", () => {
    expect(isChunkLoadError(new TypeError("Failed to fetch dynamically imported module: https://x/assets/Tasks-abc.js"))).toBe(true)
    expect(isChunkLoadError(new TypeError("error loading dynamically imported module"))).toBe(true)
    expect(isChunkLoadError(new TypeError("Importing a module script failed."))).toBe(true)
    expect(isChunkLoadError(new Error("Unable to preload CSS for /assets/Rules-abc.css"))).toBe(true)
    expect(isChunkLoadError(new TypeError("Cannot read properties of undefined (reading 'id')"))).toBe(false)
  })

  it("reloads once, and not again within the window, so a missing file cannot loop", () => {
    const reload = vi.fn()
    expect(reloadOnceForNewVersion(1_000_000, reload)).toBe(true)
    expect(reloadOnceForNewVersion(1_000_000 + RELOAD_WINDOW_MS - 1, reload)).toBe(false)
    expect(reload).toHaveBeenCalledTimes(1)
    expect(reloadOnceForNewVersion(1_000_000 + RELOAD_WINDOW_MS + 1, reload)).toBe(true)
  })

  it("the error page shows the error's own message under Details", () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    render(<ErrorBoundary><Boom /></ErrorBoundary>)
    expect(screen.getByTestId("error-detail").textContent).toContain("Error: broken node")
    expect(errorLine(new Error("a\n  b"))).toBe("Error: a b")
    vi.restoreAllMocks()
  })
})
