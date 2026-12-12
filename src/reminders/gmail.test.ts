import { describe, expect, it } from "vitest"
import { gmailComposeUrl } from "./gmail"

describe("gmailComposeUrl", () => {
  it("opens Gmail's compose window with the address, subject and body filled in", () => {
    const url = new URL(gmailComposeUrl("maya@example.org", "Two tasks & a question", "Hi Maya,\n\nLine two?"))
    expect(url.origin).toBe("https://mail.google.com")
    expect(url.pathname).toBe("/mail/")
    expect(url.searchParams.get("view")).toBe("cm")
    expect(url.searchParams.get("to")).toBe("maya@example.org")
    expect(url.searchParams.get("su")).toBe("Two tasks & a question")
    expect(url.searchParams.get("body")).toBe("Hi Maya,\n\nLine two?")
  })
})
