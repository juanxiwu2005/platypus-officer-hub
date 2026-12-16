// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { OneClub } from "./AccountScreens"
import { serverCopy as c } from "./copy"

// One club per account (docs/adr/0001-one-club-per-account.md): the screen shown when joining or creating another club is refused.
afterEach(cleanup)

describe("OneClub", () => {
  it("explains the refused join, opens the account's club, and offers sign-out", () => {
    const onOpen = vi.fn(), onSignOut = vi.fn()
    render(<OneClub email="officer@example.test" join onOpen={onOpen} onSignOut={onSignOut} />)
    expect(screen.getByRole("heading", { name: c.oneClub.title })).toBeTruthy()
    expect(screen.getByTestId("one-club").textContent).toBe(c.oneClub.join)
    fireEvent.click(screen.getByRole("button", { name: c.oneClub.open }))
    expect(onOpen).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByTestId("sign-out"))
    expect(onSignOut).toHaveBeenCalledTimes(1)
  })

  it("explains a refused club creation in its own words", () => {
    render(<OneClub email={null} join={false} onOpen={() => {}} onSignOut={() => {}} />)
    expect(screen.getByTestId("one-club").textContent).toBe(c.oneClub.create)
  })
})
