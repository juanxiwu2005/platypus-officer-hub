import { afterEach, describe, expect, it } from "vitest"
import { CHAT_KEY, clearAskChats } from "../lib/askStorage"

afterEach(() => localStorage.clear())

// Juanxi 2026-12-12: a sign-out leaves no Ask conversation behind for the next person on this browser.
describe("clearing saved Ask chats", () => {
  it("removes the demo chat and every account-scoped chat, and keeps other storage", () => {
    localStorage.setItem(CHAT_KEY, "[]")
    localStorage.setItem(`${CHAT_KEY}.${JSON.stringify(["account-a", "club-1", "maya"])}`, "[]")
    localStorage.setItem(`${CHAT_KEY}.${JSON.stringify(["account-b", "club-2", "alex"])}`, "[]")
    localStorage.setItem("platypus.v1.chatter", "keep")
    localStorage.setItem("platypus.server.club", "club-1")
    clearAskChats()
    expect(Object.keys(localStorage).sort()).toEqual(["platypus.server.club", "platypus.v1.chatter"])
  })
})
