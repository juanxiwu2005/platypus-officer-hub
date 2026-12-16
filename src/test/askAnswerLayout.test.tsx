import { afterEach, describe, expect, it } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import AnswerCard from "../components/rail/AnswerCard"
import { StoreProvider } from "../data/store"
import { RailProvider } from "../components/rail/RailContext"
import type { ChatCard } from "../lib/assistant"

// Juanxi 2026-12-12: the closing reads as body text, sources are underlined text links, the label shows once, and a report says thanks.
const card: Extract<ChatCard, { kind: "answer" }> = {
  kind: "answer", question: "Who can submit?", conclusion: "Only the top three officers can submit.", points: ["Advisors can't."],
  closing: "Check who holds the roles before a deadline.", citations: ["ASU-R-026", "task-1"], label: "AI draft · mock",
  sources: [{ id: "ASU-R-026", kind: "policy", label: "Operation and Start-Up Funding", href: "https://example.org/rule" }, { id: "task-1", kind: "task", label: "Submit the budget" }],
}
const show = () => render(<MemoryRouter><StoreProvider><RailProvider><AnswerCard card={card} /></RailProvider></StoreProvider></MemoryRouter>)

afterEach(cleanup)

describe("the answer card layout", () => {
  it("opens with the source count, keeps the closing in body text and shows sources as links", () => {
    show()
    expect(screen.getByText(/I checked 2 sources, and here's what I found/)).toBeTruthy()
    const closing = screen.getByText("Check who holds the roles before a deadline.")
    expect(closing.className).toBe("answer-closing")
    const link = screen.getByRole("link", { name: /Operation and Start-Up Funding/ })
    expect(link.className).toBe("answer-source-link")
    expect(screen.getByRole("button", { name: "Task: Submit the budget" }).className).toBe("answer-source-link")
    expect(screen.getAllByText("AI draft · mock")).toHaveLength(1)
  })
  it("thanks the person after \"This is wrong\"", () => {
    show()
    fireEvent.click(screen.getByRole("button", { name: "This is wrong" }))
    expect(screen.getByTestId("feedback-thanks").textContent).toBe("Thank you, this was sent for review.")
  })
})
