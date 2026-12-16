import { afterEach, describe, expect, it } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import { ServerSessionContext } from "../../server/session"
import { InviteLink } from "./InviteLink"

afterEach(cleanup)

describe("Settings invite link", () => {
  it("on the server says who can use the real invitation and offers no officer preview", () => {
    render(<ServerSessionContext.Provider value={{ email: "pres@example.org", menu: null }}><InviteLink code="abc 123" club="Robotics Club" /></ServerSessionContext.Provider>)
    expect(screen.getByText("Anyone with this link can join Robotics Club. Each officer opens it, picks their own position and signs in with their own email. Share it only with your officers.")).toBeTruthy()
    expect((screen.getByLabelText("Invite link") as HTMLInputElement).value).toMatch(/#\/join\?invite=abc%20123$/)
    expect(screen.queryByText(/this browser/i)).toBeNull()
    expect(screen.queryByRole("link", { name: "Open officer preview" })).toBeNull()
    expect(screen.getByRole("button", { name: "Copy link" })).toBeTruthy()
  })

  it("in the demo build keeps the browser-profile preview", () => {
    render(<InviteLink code="abc" club="Robotics Club" />)
    expect(screen.getByText("Works only in this browser profile.")).toBeTruthy()
    expect(screen.getByLabelText("Officer preview link")).toBeTruthy()
    expect(screen.getByRole("link", { name: "Open officer preview" }).getAttribute("href")).toMatch(/#\/join\?invite=abc$/)
  })
})
