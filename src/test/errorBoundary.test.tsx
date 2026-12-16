import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { ErrorBoundary, clearSavedDemo } from "../main"
import { FRESH_PARAM, MAX_AUTO_RELOADS, RELOAD_WINDOW_MS, errorLine, freshUrl, isChunkLoadError, reloadForNewVersion, stripFreshParam } from "../lib/chunkReload"

const build = vi.hoisted(() => ({ server: false, info: { version: "test", commit: "test", branch: "test", context: "deploy-preview" } }))
vi.mock("../server/session", async orig => ({ ...(await orig<typeof import("../server/session")>()), serverBuild: () => build.server }))
vi.mock("../lib/buildInfo", () => ({ BUILD_INFO: build.info }))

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

  it("on the server version, says the club's data is safe and offers Reload and the home page, no reset", () => {
    cleanup()
    build.server = true
    try {
      render(<ErrorBoundary><Boom /></ErrorBoundary>)
      const page = screen.getByTestId("app-error").textContent ?? ""
      expect(page).toMatch(/safe on the server/)
      expect(page).not.toMatch(/demo/i)
      expect(screen.queryByTestId("error-reset")).toBeNull()
      expect(screen.getAllByRole("button").map(button => button.textContent)).toEqual(["Reload", "Open the home page"])
    } finally { build.server = false }
  })
})

describe("error boundary in server mode", () => {
  beforeEach(() => { cleanup(); vi.spyOn(console, "error").mockImplementation(() => {}) })
  afterEach(() => { vi.restoreAllMocks(); cleanup() })

  it("says the club's data is on the server and offers no reset, which would also sign the person out", () => {
    render(<ErrorBoundary server><Boom /></ErrorBoundary>)
    const page = screen.getByTestId("app-error")
    expect(page.textContent).toMatch(/Reload first/)
    expect(page.textContent).toMatch(/safe on the server/)
    expect(page.textContent).not.toMatch(/demo|example club|damaged/i)
    expect(screen.getByRole("button", { name: "Reload" })).toBeTruthy()
    expect(screen.queryByTestId("error-reset")).toBeNull()
  })

  it("a file that did not download says the same, without the preview note", async () => {
    window.sessionStorage.setItem("platypus.reloadedForNewVersion", `${Date.now()}:${MAX_AUTO_RELOADS}`)
    function Missing(): never { throw new TypeError("Importing a module script failed.") }
    render(<ErrorBoundary server><Missing /></ErrorBoundary>)
    const page = await screen.findByTestId("app-error")
    expect(page.textContent).toMatch(/safe on the server/)
    expect(page.textContent).not.toMatch(/demo|Netlify/i)
    expect(screen.getByRole("button", { name: "Load the latest version" })).toBeTruthy()
    window.sessionStorage.clear()
  })
})

describe("error page ways out and unsaved changes (F-04)", () => {
  beforeEach(() => { cleanup(); window.sessionStorage.clear(); vi.spyOn(console, "error").mockImplementation(() => {}) })
  afterEach(() => { vi.restoreAllMocks(); cleanup(); window.sessionStorage.clear(); window.location.hash = "" })
  function Missing(): never { throw new TypeError("Importing a module script failed.") }

  it("server error page offers Open the home page", () => {
    window.location.hash = "#/tasks/broken"
    const reload = vi.fn()
    const location = window.location
    vi.spyOn(window, "location", "get").mockReturnValue({ reload, get hash() { return location.hash }, set hash(value: string) { location.hash = value } } as unknown as Location)
    render(<ErrorBoundary server><Boom /></ErrorBoundary>)
    fireEvent.click(screen.getByRole("button", { name: "Open the home page" }))
    expect(location.hash).toBe("#/")
    expect(reload).toHaveBeenCalledTimes(1)
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Platypus could not open this page")
    expect(screen.getByRole("alert").tagName).toBe("P")
  })

  it("does not reload by itself and never says the data is safe while changes are still saving", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("offline"))
    render(<ErrorBoundary server unsaved={() => true}><Missing /></ErrorBoundary>)
    const page = await screen.findByTestId("app-error")
    expect(page.textContent).toContain("Some changes are not saved yet. Wait for \"Saved\", then reload.")
    expect(page.textContent).not.toMatch(/safe on the server/)
    expect(window.sessionStorage.getItem("platypus.reloadedForNewVersion")).toBeNull()
    expect(screen.getByRole("button", { name: "Load the latest version" })).toBeTruthy()
  })

  it("a render error with unsaved changes says so instead of 'safe'", () => {
    render(<ErrorBoundary server unsaved={() => true}><Boom /></ErrorBoundary>)
    const page = screen.getByTestId("app-error").textContent ?? ""
    expect(page).toMatch(/Some changes are not saved yet/)
    expect(page).not.toMatch(/safe on the server/)
  })
})

describe("a preview locked by Netlify's team login (F-23)", () => {
  beforeEach(() => {
    cleanup()
    vi.spyOn(console, "error").mockImplementation(() => {})
    // Automatic reloads are used up, so the page shows what it would say instead.
    window.sessionStorage.setItem("platypus.reloadedForNewVersion", `${Date.now()}:${MAX_AUTO_RELOADS}`)
  })
  afterEach(() => { vi.restoreAllMocks(); cleanup(); window.sessionStorage.clear(); build.info.context = "deploy-preview" })
  function Missing(): never { throw new TypeError("Failed to fetch dynamically imported module: https://x.example/assets/Tasks-abc.js") }
  const answer = (status: number, type: ResponseType = "basic") => ({ status, type }) as Response

  it.each([
    ["401", answer(401)],
    ["403", answer(403)],
    ["a redirect to Netlify's sign-in", answer(0, "opaqueredirect")],
  ])("asks to sign in to Netlify again on %s, without blaming the connection", async (_name, reply) => {
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(reply)
    render(<ErrorBoundary server><Missing /></ErrorBoundary>)
    const page = await screen.findByTestId("app-error")
    expect(page.textContent).toContain("This preview needs you to sign in to Netlify again.")
    expect(page.textContent).not.toMatch(/Check the connection/)
    expect(screen.getAllByRole("button").map(button => button.textContent)).toEqual(["Sign in to Netlify"])
    expect(fetch).toHaveBeenCalledWith(window.location.pathname, expect.objectContaining({ cache: "no-store", redirect: "manual", credentials: "same-origin" }))
  })

  it("keeps today's page when the preview answers normally or the check fails", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(answer(200)).mockRejectedValueOnce(new TypeError("offline"))
    for (let i = 0; i < 2; i++) {
      render(<ErrorBoundary server><Missing /></ErrorBoundary>)
      const page = await screen.findByTestId("app-error")
      expect(page.textContent).toMatch(/Check the connection/)
      expect(page.textContent).not.toMatch(/Netlify/)
      expect(screen.getByRole("button", { name: "Load the latest version" })).toBeTruthy()
      cleanup()
    }
  })

  it("never asks on a production build", () => {
    build.info.context = "production"
    const fetch = vi.spyOn(globalThis, "fetch")
    render(<ErrorBoundary server><Missing /></ErrorBoundary>)
    expect(fetch).not.toHaveBeenCalled()
    expect(screen.getByTestId("app-error").textContent).toMatch(/Check the connection/)
  })
})

describe("clearSavedDemo", () => {
  it("removes every saved key without going through the store, and leaves other sites alone", () => {
    window.localStorage.setItem("platypus.v1.demo", "{broken")
    window.localStorage.setItem("platypus.v1.chat", "[]")
    window.localStorage.setItem("platypus.v2.railOpen", "1")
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

  it("loads the page fresh by itself at most twice a minute, so a missing file cannot loop", () => {
    const go = vi.fn()
    expect(MAX_AUTO_RELOADS).toBe(2)
    expect(reloadForNewVersion(1_000_000, go)).toBe(true)
    expect(reloadForNewVersion(1_000_000 + 5_000, go)).toBe(true)
    expect(reloadForNewVersion(1_000_000 + 10_000, go)).toBe(false)
    expect(go).toHaveBeenCalledTimes(2)
    expect(reloadForNewVersion(1_000_000 + RELOAD_WINDOW_MS + 1, go)).toBe(true)
    expect(go).toHaveBeenCalledTimes(3)
  })

  it("a fresh load uses a new address before the hash, so no cached copy answers, and the app removes it again", () => {
    expect(freshUrl("https://x.example/?a=1#/playbook", 42)).toBe(`https://x.example/?a=1&${FRESH_PARAM}=42#/playbook`)
    expect(freshUrl(`https://x.example/?${FRESH_PARAM}=1#/`, 7)).toBe(`https://x.example/?${FRESH_PARAM}=7#/`)
    window.history.replaceState(null, "", `/?${FRESH_PARAM}=5#/playbook`)
    stripFreshParam()
    expect(window.location.search).toBe("")
    expect(window.location.hash).toBe("#/playbook")
  })

  it("a file that did not download gets its own page: no 'damaged data', no reset, one 'Load the latest version'", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    window.sessionStorage.setItem("platypus.reloadedForNewVersion", `${Date.now()}:${MAX_AUTO_RELOADS}`)
    function Missing(): never { throw new TypeError("Importing a module script failed.") }
    render(<ErrorBoundary><Missing /></ErrorBoundary>)
    const page = await screen.findByTestId("app-error")
    expect(page.textContent).toContain("Platypus could not load this page")
    expect(page.textContent).toMatch(/saved demo is fine/i)
    expect(page.textContent).not.toMatch(/damaged/)
    expect(screen.queryByTestId("error-reset")).toBeNull()
    expect(screen.getByRole("button", { name: "Load the latest version" })).toBeTruthy()
    vi.restoreAllMocks()
  })

  it("the error page shows the error's own message under Details", () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    render(<ErrorBoundary><Boom /></ErrorBoundary>)
    expect(screen.getByTestId("error-detail").textContent).toContain("Error: broken node")
    expect(errorLine(new Error("a\n  b"))).toBe("Error: a b")
    vi.restoreAllMocks()
  })
})
