import { afterEach, describe, expect, it } from "vitest"
import { appendChat, chatOwner, clearAskHistory, readChat, writeChat, CHAT_KEY } from "../lib/askHistory"

const alex = chatOwner({ org: { id: "club-1" }, viewerId: "alex" })
const sam = chatOwner({ org: { id: "club-1" }, viewerId: "sam" })
const otherClub = chatOwner({ org: { id: "club-2" }, viewerId: "alex" })

describe("Ask history belongs to one club and person", () => {
  afterEach(() => localStorage.clear())

  it("shows a saved chat only to the person and club that saved it", () => {
    writeChat(alex, [{ id: "1", text: "Alex's question" }])
    expect(readChat(alex)).toHaveLength(1)
    expect(readChat(sam)).toEqual([])
    expect(readChat(otherClub)).toEqual([])
  })

  it("never shows a chat saved before the owner mark existed", () => {
    localStorage.setItem(CHAT_KEY, JSON.stringify([{ id: "old", text: "Someone else's chat" }]))
    expect(readChat(alex)).toEqual([])
  })

  it("signing out removes the chat", () => {
    writeChat(alex, [{ id: "1" }])
    clearAskHistory()
    expect(readChat(alex)).toEqual([])
    expect(localStorage.getItem(CHAT_KEY)).toBeNull()
  })

  it("a late reply joins only its own person's saved chat", () => {
    writeChat(alex, [{ id: "1" }])
    appendChat(alex, { id: "2" })
    expect(readChat(alex)).toHaveLength(2)
    appendChat(sam, { id: "3" })
    expect(readChat(alex)).toHaveLength(2)
    clearAskHistory()
    appendChat(alex, { id: "4" })
    expect(readChat(alex)).toEqual([])
  })
})
