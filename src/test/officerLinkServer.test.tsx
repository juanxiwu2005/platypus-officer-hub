import { afterEach, describe, expect, it } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { StoreProvider } from "../data/store"
import { seedDemo } from "../data/seed"
import { ServerSessionContext } from "../server/session"
import Officer from "../pages/Officer"

/** Launch cleanup: an old officer task link opened on the server says nothing about a local demo or "this browser". */
const page = (server: boolean) => {
  const tree = <MemoryRouter initialEntries={["/officer?token=nothing.here"]}><StoreProvider initial={seedDemo(undefined, "v2")}><Officer /></StoreProvider></MemoryRouter>
  return render(server ? <ServerSessionContext.Provider value={{ email: "sam@example.org", menu: null }}>{tree}</ServerSessionContext.Provider> : tree)
}
afterEach(cleanup)

describe("an officer task link that does not open", () => {
  // The server never lets an older same-browser link act for someone (reminders port, 7b9823ae), so it points to Tasks instead.
  it("on the server: no demo line, and the older link points to the task in Platypus, not the browser", () => {
    page(true)
    expect(screen.getByRole("status").textContent).toBe("This older task link no longer works. Open your task from Tasks in Platypus, or ask the president for a fresh link.")
    expect(screen.getByRole("link", { name: "Open Tasks" }).getAttribute("href")).toBe("/tasks")
    expect(document.body.textContent).not.toMatch(/demo|this browser/i)
  })
  it("in the demo build keeps the local-link wording", () => {
    page(false)
    expect(screen.getByText(/^Local demo · no account needed/)).toBeTruthy()
    expect(screen.getByRole("status").textContent).toMatch(/unavailable in this browser/)
  })
})
