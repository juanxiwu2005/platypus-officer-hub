import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { HashRouter } from "react-router-dom"
import App from "../App"
import { StoreProvider, useStore } from "../data/store"
import { seedDemo } from "../data/seed"
import { ASU_PLAYBOOK } from "../data/asuPlaybook"
import { communityQuestions, readScope, SCOPE_KEY_PREFIX, similarCommunityQuestions } from "../data/community"
import { changePlaybook, MAX_ANSWER_TEXT, MAX_QUESTION_TEXT, PLAYBOOK_CATEGORIES, playbookOf } from "../data/playbook"
import { policySourceById } from "../data/policyCatalog"
import type { DemoState } from "../data/types"

/**
 * Playbook community library (Juanxi, 2026-12-11): the preset ASU Playbook, the "Show" menu (Our club / Our community / both),
 * the President's "submit to the community" choice, and suggestion A (similar community questions while typing). Fictional demo.
 */
vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} })
beforeEach(() => { window.localStorage.clear(); window.sessionStorage.clear() })
afterEach(() => { cleanup(); vi.restoreAllMocks(); window.sessionStorage.clear() })

const as = (s: DemoState, viewerId: string): DemoState => ({ ...s, viewerId })
let latest: DemoState | null = null
function Spy() { latest = useStore().state; return null }
async function open(s: DemoState) {
  window.location.hash = "#/playbook"
  render(<StoreProvider initial={s}><HashRouter><App /><Spy /></HashRouter></StoreProvider>)
  expect(await screen.findByRole("heading", { level: 1, name: "Playbook" })).toBeTruthy()
}
const scope = () => screen.getByTestId<HTMLSelectElement>("pb-scope")

describe("the preset ASU Playbook", () => {
  it("fits the Playbook's limits and cites only known ASU records", () => {
    expect(ASU_PLAYBOOK.length).toBeGreaterThanOrEqual(80)
    const ids = new Set<string>(), universal = new Set(PLAYBOOK_CATEGORIES.map(c => c.id))
    for (const q of ASU_PLAYBOOK) {
      expect(ids.has(q.id)).toBe(false); ids.add(q.id)
      expect(q.text.length).toBeLessThanOrEqual(MAX_QUESTION_TEXT)
      expect(universal.has(q.category)).toBe(true)
      expect(q.answers.length).toBeGreaterThan(0)
      for (const id of q.policyIds) expect(policySourceById(id), id).not.toBeNull()
      for (const a of q.answers) {
        expect(ids.has(a.id)).toBe(false); ids.add(a.id)
        expect(a.text.length).toBeGreaterThan(0)
        expect(a.text.length).toBeLessThanOrEqual(MAX_ANSWER_TEXT)
        if (a.kind === "rule") expect(policySourceById(a.policyId ?? ""), a.id).not.toBeNull()
      }
    }
  })

  it("filters by category and suggests a similar community question", () => {
    expect(communityQuestions("food").every(q => q.category === "food")).toBe(true)
    expect(communityQuestions(null)).toBe(ASU_PLAYBOOK)
    expect(similarCommunityQuestions("Who can submit USG-T purchase requests?")[0]?.text).toBe("Who can submit USG-T budget and purchase requests?")
    expect(similarCommunityQuestions("")).toEqual([])
  })
})

describe("Show: Our club / Our community / both", () => {
  it("starts at both, and the menu narrows to the club or to the read-only community", async () => {
    await open(seedDemo(undefined, "v2"))
    expect(scope().value).toBe("both")
    fireEvent.change(scope(), { target: { value: "club" } })
    expect(screen.queryAllByTestId("pb-community-question")).toHaveLength(0)
    expect(screen.getAllByTestId("pb-question").length).toBeGreaterThan(0)

    fireEvent.change(scope(), { target: { value: "community" } })
    expect(screen.queryAllByTestId("pb-question")).toHaveLength(0)
    const first = screen.getAllByTestId("pb-community-question")[0]
    expect(within(first).getByText("Community")).toBeTruthy()
    fireEvent.click(within(first).getByRole("button", { expanded: false }))
    const answers = within(first).getAllByTestId("pb-community-answer")
    expect(answers.length).toBeGreaterThan(0)
    // Read-only: an answer is text with its source, not a button that opens Details.
    expect(answers[0].tagName).not.toBe("BUTTON")
    expect(answers[0].textContent).toContain("ASU rule book")

    // Both: the club's own questions come first, then the community's (one category keeps the page short).
    fireEvent.change(scope(), { target: { value: "both" } })
    fireEvent.click(within(screen.getByTestId("pb-cats")).getByRole("button", { name: "Funding" }))
    const rows = Array.from(document.querySelectorAll<HTMLElement>(".pb-questions > li"))
    const firstCommunity = rows.findIndex(li => li.dataset.testid === "pb-community-question")
    expect(firstCommunity).toBeGreaterThan(0)
    expect(rows.slice(0, firstCommunity).every(li => li.dataset.testid === "pb-question")).toBe(true)
  })

  it("a new club with no questions sees its empty card and the community list under it", async () => {
    await open({ ...seedDemo(undefined, "v2"), playbook: undefined })
    expect(scope().value).toBe("both")
    expect(screen.getByTestId("pb-empty").textContent).toContain("No questions yet.")
    expect(screen.getAllByTestId("pb-community-question").length).toBeGreaterThan(0)
    fireEvent.change(scope(), { target: { value: "club" } })
    expect(screen.queryAllByTestId("pb-community-question")).toHaveLength(0)
  })

  it("remembers each viewer's last pick in this browser", async () => {
    const s = seedDemo(undefined, "v2")
    await open(s)
    fireEvent.change(scope(), { target: { value: "community" } })
    expect(window.localStorage.getItem(SCOPE_KEY_PREFIX + s.viewerId)).toBe("community")
    cleanup()
    await open(s)
    expect(scope().value).toBe("community")
    cleanup()
    const other = s.people.find(person => person.id !== s.viewerId)?.id ?? "someone-else"
    expect(readScope(other)).toBe("both")
    window.localStorage.setItem(SCOPE_KEY_PREFIX + s.viewerId, "nonsense")
    expect(readScope(s.viewerId)).toBe("both")
  })

  it("keeps Show on the left and the action buttons together on the right", async () => {
    await open(seedDemo(undefined, "v2"))
    const actions = document.querySelector(".page-actions") as HTMLElement
    const buttons = within(actions).getByTestId("pb-add-open").closest(".pb-head-buttons")
    expect(buttons?.parentElement).toBe(actions)
    expect(buttons?.contains(scope())).toBe(false)
  })
})

describe("New question: submit to the community and similar community questions", () => {
  it("the President picks a similar community question and submits the answer for review", async () => {
    await open(seedDemo(undefined, "v2"))
    fireEvent.click(screen.getByTestId("pb-add-open"))
    const form = await screen.findByTestId("pb-new-detail")
    fireEvent.change(within(form).getByTestId("pb-new-question"), { target: { value: "Who can submit USG-T purchase requests?" } })
    const hint = within(form).getByTestId("pb-similar-community")
    expect(hint.textContent).toContain("Who can submit USG-T budget and purchase requests?")
    fireEvent.click(within(hint).getByRole("button", { name: "Use this question" }))
    expect(within(form).getByTestId<HTMLInputElement>("pb-new-question").value).toBe("Who can submit USG-T budget and purchase requests?")
    expect(within(form).queryByTestId("pb-similar-community")).toBeNull()

    fireEvent.change(within(form).getByLabelText("Answer"), { target: { value: "Our Treasurer keeps the quotes and the President submits." } })
    fireEvent.click(within(form).getByTestId("pb-share"))
    fireEvent.click(within(form).getByTestId("pb-new-post"))
    expect((await screen.findByTestId("pb-submitted")).textContent).toContain("after an admin approves it")

    const p = playbookOf(latest!)
    const q = p.questions.find(x => x.text === "Who can submit USG-T budget and purchase requests?")!
    expect(q.communityId).toBe("asu-q-01")
    expect(p.answers.find(a => a.questionId === q.id)?.share).toBe("pending")
  })

  it("an officer who is not the President gets no submit choice", async () => {
    await open(as(seedDemo(undefined, "v2"), "sam"))
    fireEvent.click(screen.getByTestId("pb-add-open"))
    const form = await screen.findByTestId("pb-new-detail")
    expect(within(form).queryByTestId("pb-share")).toBeNull()
  })
})

describe("the model", () => {
  it("refuses a submit from anyone but the President and keeps a community link when read", () => {
    const s = seedDemo(undefined, "v2")
    const q = playbookOf(s).questions[0]
    const tip = { kind: "addAnswer" as const, id: "pa-new", questionId: q.id, answerKind: "experience" as const, text: "A tip.", submit: true }
    const sam = as(s, "sam")
    expect(changePlaybook(sam, tip)).toBe(sam)
    const after = changePlaybook(s, tip)
    expect(playbookOf(after).answers.find(a => a.id === "pa-new")?.share).toBe("pending")
    expect(changePlaybook(s, { kind: "addQuestion", id: "pq-x", text: "Odd link", category: "food", roleIds: "all", communityId: "Bad id!" })).toBe(s)
    const read = playbookOf({ ...s, playbook: { ...playbookOf(s), questions: [{ ...q, communityId: "asu-q-02" }, { ...q, id: "pq-y", communityId: "<b>" }] } })
    expect(read.questions[0].communityId).toBe("asu-q-02")
    expect(read.questions[1].communityId).toBeUndefined()
  })
})
