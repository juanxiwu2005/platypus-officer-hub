import { afterEach, describe, expect, it, vi } from "vitest"
import { useState } from "react"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { CardDeck, ChapterList, PathStations, ReadingList, TeamLearningTable } from "../components/learn"
import type { Chapter, ReadingId, Station } from "../data/learning/types"

afterEach(cleanup)

// A tiny fictional fixture: three cards in a required chapter, one optional chapter.
const card = (n: number, extra: Partial<Chapter["cards"][number]> = {}) => ({ id: `c1-0${n}`, chapterId: "c1" as const, question: `Question ${n}?`, answer: `Answer ${n}.`, sources: [`FIC-R-00${n}`], ...extra })
const CHAPTER: Chapter = { id: "c1", title: "Room bookings", required: true, readFirst: "reservations", cards: [card(1, { detail: "Detail one.", conflict: "Two guides give different lead times." }), card(2), card(3)] }
const OPTIONAL: Chapter = { id: "c9", title: "Club history", required: false, cards: [{ id: "c9-01", chapterId: "c9", question: "Founded?", answer: "Long ago.", sources: [] }] }
const TITLES = { handbook: "Handbook", eventGuidelines: "Event guide", funding: "Funding", reservations: "Reservations", outdoor: "Outdoor", foodSafety: "Food safety" } satisfies Record<ReadingId, string>

function DeckHarness({ onMark = () => {}, initialKnown = [] as string[], readFirst }: { onMark?: (id: string, known: boolean) => void; initialKnown?: string[]; readFirst?: { title: string; read: boolean; href: string | null } }) {
  const [open, setOpen] = useState(false)
  const [known, setKnown] = useState<ReadonlySet<string>>(new Set(initialKnown))
  return <main>
    <button type="button" onClick={() => setOpen(true)}>Study</button>
    {open && <CardDeck chapter={CHAPTER} known={known} readFirst={readFirst} onClose={() => setOpen(false)}
      onMark={(id, k) => { onMark(id, k); setKnown(s => { const n = new Set(s); if (k) n.add(id); else n.delete(id); return n }) }} />}
  </main>
}
function openDeck() {
  const opener = screen.getByRole("button", { name: "Study" })
  opener.focus(); fireEvent.click(opener)
  return { opener, dialog: screen.getByRole("dialog", { name: "Room bookings" }) }
}
const deckCard = () => screen.getByTestId("deck-card")
const count = () => screen.getByTestId("deck-count").textContent

describe("CardDeck", () => {
  it("is a modal dialog portalled outside <main>, labelled by the chapter and focused on the card", () => {
    render(<DeckHarness />)
    const { dialog } = openDeck()
    expect(dialog.getAttribute("aria-modal")).toBe("true")
    expect(document.querySelector("main")!.contains(dialog)).toBe(false)
    expect(document.body.contains(dialog)).toBe(true)
    expect(document.querySelector("main")!.textContent).not.toContain("Question 1?")
    expect(document.activeElement).toBe(deckCard())
    expect(count()).toBe("Card 1 of 3")
  })

  it("flips on click and on Space or Enter, showing answer, detail, conflict warning and sources", () => {
    render(<DeckHarness />)
    openDeck()
    expect(deckCard().textContent).toContain("Question 1?")
    expect(screen.queryByRole("button", { name: "Got it" })).toBeNull()
    fireEvent.click(deckCard(), { detail: 1 })
    expect(deckCard().getAttribute("data-side")).toBe("back")
    expect(deckCard().textContent).toContain("Answer 1.")
    expect(deckCard().textContent).toContain("Detail one.")
    expect(screen.getByTestId("deck-conflict").textContent).toContain("different lead times")
    expect(deckCard().textContent).toContain("FIC-R-001")
    fireEvent.keyDown(deckCard(), { key: " " })
    expect(deckCard().getAttribute("data-side")).toBe("front")
    // The click a browser sends for the same key press does not flip the card back.
    fireEvent.click(deckCard(), { detail: 0 })
    expect(deckCard().getAttribute("data-side")).toBe("front")
    fireEvent.keyDown(deckCard(), { key: "Enter" })
    expect(deckCard().getAttribute("data-side")).toBe("back")
  })

  it("Got it marks the card and leaves the round; Again moves it to the end", () => {
    const mark = vi.fn()
    render(<DeckHarness onMark={mark} />)
    openDeck()
    fireEvent.click(deckCard(), { detail: 1 })
    fireEvent.click(screen.getByRole("button", { name: "Again" }))
    expect(mark).not.toHaveBeenCalled()
    expect(deckCard().textContent).toContain("Question 2?")
    expect(deckCard().getAttribute("data-side")).toBe("front")
    expect(document.activeElement).toBe(deckCard())
    fireEvent.click(deckCard(), { detail: 1 })
    fireEvent.click(screen.getByRole("button", { name: "Got it" }))
    expect(mark).toHaveBeenCalledWith("c1-02", true)
    expect(count()).toBe("Card 1 of 2")
    expect(deckCard().textContent).toContain("Question 3?")
    // Round is now 3, 1: Card 1 was sent to the end.
    fireEvent.keyDown(deckCard(), { key: "ArrowRight" })
    expect(deckCard().textContent).toContain("Question 1?")
    fireEvent.keyDown(deckCard(), { key: "ArrowLeft" })
    expect(deckCard().textContent).toContain("Question 3?")
    for (const n of [3, 1]) {
      expect(deckCard().textContent).toContain(`Question ${n}?`)
      fireEvent.click(deckCard(), { detail: 1 })
      fireEvent.click(screen.getByRole("button", { name: "Got it" }))
    }
    expect(screen.getByTestId("deck-done").textContent).toContain("3 of 3 known")
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Study again" }))
    // Every card is known now, so the next round studies them all.
    fireEvent.click(screen.getByRole("button", { name: "Study again" }))
    expect(count()).toBe("Card 1 of 3")
  })

  it("studies only the cards not yet known", () => {
    render(<DeckHarness initialKnown={["c1-01", "c1-03"]} />)
    openDeck()
    expect(count()).toBe("Card 1 of 1")
    expect(deckCard().textContent).toContain("Question 2?")
  })

  it("Escape closes and focus returns to the opener", () => {
    render(<DeckHarness />)
    const { opener } = openDeck()
    // The page behind the deck is switched off while it is open (isolateDialog sets the inert property).
    const covered = () => [...document.body.children].some(el => (el as HTMLElement).inert && el.contains(opener))
    expect(covered()).toBe(true)
    fireEvent.keyDown(document.activeElement!, { key: "Escape" })
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(document.activeElement).toBe(opener)
    expect(covered()).toBe(false)
  })

  it("Close button closes; the read-first hint shows only while unread and links out safely", () => {
    const { rerender } = render(<DeckHarness readFirst={{ title: "Reservations Guide", read: false, href: "https://example.org/fictional-reservations" }} />)
    openDeck()
    const link = within(screen.getByTestId("deck-read-first")).getByRole("link", { name: "Reservations Guide" })
    expect(link.getAttribute("target")).toBe("_blank")
    expect(link.getAttribute("rel")).toBe("noopener noreferrer")
    fireEvent.click(screen.getByRole("button", { name: "Close" }))
    expect(screen.queryByRole("dialog")).toBeNull()
    rerender(<DeckHarness readFirst={{ title: "Reservations Guide", read: true, href: null }} />)
    openDeck()
    expect(screen.queryByTestId("deck-read-first")).toBeNull()
  })
})

describe("CardDeck without a harness", () => {
  it("renders into document.body even when its parent is inside <main>", () => {
    render(<main data-testid="page"><CardDeck chapter={CHAPTER} known={new Set()} onMark={() => {}} onClose={() => {}} /></main>)
    expect(screen.getByTestId("page").querySelector("[role=dialog]")).toBeNull()
    expect(screen.getByRole("dialog").parentElement?.parentElement).toBe(document.body)
  })
})

describe("ReadingList", () => {
  const items = [
    { id: "funding" as const, title: "Funding Guide", why: "Explains how club money is requested.", href: "https://example.org/fictional-funding", read: false },
    { id: "outdoor" as const, title: "Outdoor Events", why: "Explains outdoor permits.", href: null, read: true },
  ]
  it("toggles read state with aria-pressed and keeps the why text out of the DOM until opened", () => {
    const toggle = vi.fn()
    render(<ReadingList items={items} onToggle={toggle} />)
    const [first, second] = screen.getAllByRole("button", { name: /^Mark read:/ })
    expect(first.getAttribute("aria-pressed")).toBe("false")
    expect(first.textContent).toBe("Mark read")
    expect(second.getAttribute("aria-pressed")).toBe("true")
    expect(second.textContent).toBe("Read")
    fireEvent.click(first); fireEvent.click(second)
    expect(toggle.mock.calls).toEqual([["funding", true], ["outdoor", false]])
    const link = screen.getByRole("link", { name: "Funding Guide" })
    expect(link.getAttribute("target")).toBe("_blank")
    expect(link.getAttribute("rel")).toBe("noopener noreferrer")
    expect(screen.queryByRole("link", { name: "Outdoor Events" })).toBeNull()
    expect(document.body.textContent).not.toContain("Explains how club money")
    const why = screen.getByRole("button", { name: "Why read Funding Guide" })
    fireEvent.focus(why)
    expect(screen.getByRole("tooltip").textContent).toBe("Explains how club money is requested.")
    fireEvent.keyDown(window, { key: "Escape" })
    expect(document.body.textContent).not.toContain("Explains how club money")
  })
  it("read-only shows the state without buttons", () => {
    render(<ReadingList items={items} onToggle={() => {}} readOnly />)
    expect(screen.queryByRole("button", { name: /^Mark read:/ })).toBeNull()
    expect(screen.getByTestId("reading-list").textContent).toContain("Read")
  })
})

const STATIONS: Station[] = [
  { id: "reading", state: "done", done: 6, total: 6 },
  { id: "cards", state: "now", done: 3, total: 8 },
  { id: "handbook", state: "notInHandoff", done: 0, total: 0 },
  { id: "firstWeek", state: "notInHandoff", done: 0, total: 5 },
  { id: "day30", state: "notInHandoff", done: 0, total: 1 },
]

describe("PathStations", () => {
  it("shows five labelled stops with counts and mutes the ones that wait for the handover", () => {
    const select = vi.fn()
    render(<PathStations stations={STATIONS} selected="cards" onSelect={select} />)
    const list = screen.getByRole("list", { name: "Learning path" })
    expect(within(list).getAllByRole("listitem")).toHaveLength(5)
    const cards = screen.getByRole("button", { name: "Rule cards: 3 of 8, current" })
    expect(cards.getAttribute("aria-pressed")).toBe("true")
    expect(cards.textContent).toContain("3/8")
    const handbook = screen.getByRole("button", { name: "Handbook: starts when your role is handed over" })
    expect(handbook.closest("li")!.className).toContain("lp-waiting")
    expect(handbook.textContent).not.toMatch(/\d/)
    fireEvent.click(screen.getByRole("button", { name: /^Reading:/ }))
    expect(select).toHaveBeenCalledWith("reading")
  })
  it("without onSelect the stops are not buttons", () => {
    render(<PathStations stations={STATIONS} />)
    expect(screen.queryAllByRole("button")).toHaveLength(0)
    expect(screen.getByRole("img", { name: "Day 30: starts when your role is handed over" })).toBeTruthy()
  })
})

describe("ChapterList", () => {
  it("shows the read-first hint only while that reading is unread, and hides optional chapters by default", () => {
    const openChapter = vi.fn()
    const { rerender } = render(<ChapterList chapters={[CHAPTER, OPTIONAL]} known={new Set(["c1-01"])} readIds={new Set()} readingTitles={TITLES} onOpen={openChapter} />)
    expect(screen.getByTestId("chapter-read-first").textContent).toBe("Read Reservations first")
    expect(screen.getByTestId("chapter-c1").textContent).toContain("Required")
    expect(screen.getByTestId("chapter-c1").textContent).toContain("1/3")
    expect(screen.getByRole("img", { name: "1 of 3 cards known" })).toBeTruthy()
    expect(screen.queryByTestId("chapter-c9")).toBeNull()
    fireEvent.click(screen.getByTestId("chapter-c1"))
    expect(openChapter).toHaveBeenCalledWith("c1")
    rerender(<ChapterList chapters={[CHAPTER, OPTIONAL]} known={new Set()} readIds={new Set<ReadingId>(["reservations"])} readingTitles={TITLES} onOpen={openChapter} showOptional />)
    expect(screen.queryByTestId("chapter-read-first")).toBeNull()
    expect(screen.getByTestId("chapter-c9").textContent).not.toContain("Required")
  })
})

describe("TeamLearningTable", () => {
  it("draws a bar and count per station and a dash before the handover", () => {
    const nudge = vi.fn()
    render(<TeamLearningTable rows={[{ personId: "p1", label: "Rowan Vale", stations: STATIONS }]} onNudge={nudge} />)
    const table = screen.getByRole("table")
    expect(within(table).getAllByRole("columnheader").map(h => h.textContent)).toEqual(["Person", "Reading", "Rule cards", "Handbook", "First week", "Day 30", ""])
    expect(screen.getByRole("img", { name: "Rowan Vale, Rule cards: 3 of 8" })).toBeTruthy()
    expect(table.querySelector('[data-station="cards"]')!.textContent).toBe("3/8")
    expect(table.querySelector('[data-station="handbook"]')!.textContent).toBe("–")
    expect(screen.getAllByRole("img", { name: /starts when your role is handed over/ })).toHaveLength(3)
    fireEvent.click(screen.getByRole("button", { name: "Nudge Rowan Vale" }))
    expect(nudge).toHaveBeenCalledWith("p1")
  })
})
