// @vitest-environment node
import { describe, expect, it } from "vitest"
import { MAIL_REF } from "./contract.ts"
import { mailRef } from "./mailRef.ts"

describe("mailRef", () => {
  it("is 16 lowercase hex characters that satisfy MAIL_REF", () => {
    expect(mailRef("test-club", "task-intent")).toMatch(MAIL_REF)
  })

  it("is stable for one email and differs across clubs and intents", () => {
    expect(mailRef("test-club", "task-intent")).toBe(mailRef("test-club", "task-intent"))
    expect(mailRef("test-club", "other-intent")).not.toBe(mailRef("test-club", "task-intent"))
    expect(mailRef("other-club", "task-intent")).not.toBe(mailRef("test-club", "task-intent"))
  })

  it("is the start of sha256 over club and intent joined by a slash", () => {
    expect(mailRef("a", "b")).toBe("c14cddc033f64b9d")
  })
})
