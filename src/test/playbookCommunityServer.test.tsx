import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { HashRouter } from "react-router-dom"
import App from "../App"
import { StoreProvider } from "../data/store"
import { seedDemo } from "../data/seed"
import { ASU_PLAYBOOK } from "../data/asuPlaybook"
import { changePlaybook } from "../data/playbook"
import { mergeCommunity, sharedQuestionId } from "../data/community"
import { ServerSessionContext, type ServerSession } from "../server/session"
import type { CommunityOverview, PlaybookCommunityClient } from "../server/client/playbookCommunity"
import { SUBMIT_DELAY_MS } from "../components/playbook/useCommunity"
import type { DemoState } from "../data/types"

/**
 * The community library on the server (Juanxi approved the table on 2026-12-12): approved club answers join "Our community"
 * without naming the club, the President's marked answers are sent for review, and a community admin approves or declines them.
 * Fictional demo data; the client is a fake.
 */
vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} })
beforeEach(() => { window.localStorage.clear(); window.sessionStorage.clear() })
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks() })

const approved = { id: "50505050-5050-4050-8050-505050505050", category: "venues" as const, question: "How early do we book a lecture hall?",
  answer: "Ask for the room three weeks ahead; the desk fills fast in April.", approvedOn: "2026-12-12" }

function fakeClient(overview: Partial<CommunityOverview> = {}) {
  let data: CommunityOverview = { ok: true, entries: [approved], mine: [], admin: false, ...overview }
  const client: PlaybookCommunityClient = {
    overview: vi.fn(async () => structuredClone(data)),
    submit: vi.fn(async (answerId: string) => { data = { ...data, mine: [...data.mine, { answerId, status: "pending" }] } }),
    review: vi.fn(async (id: string) => { data = { ...data, review: (data.review ?? []).filter(item => item.id !== id) } }),
  }
  return client
}

async function open(s: DemoState, client: PlaybookCommunityClient, questionId?: string) {
  window.location.hash = questionId ? `#/playbook?question=${encodeURIComponent(questionId)}` : "#/playbook"
  const session: ServerSession = { email: null, menu: null, playbookCommunity: client }
  render(<ServerSessionContext.Provider value={session}><StoreProvider initial={s}><HashRouter><App /></HashRouter></StoreProvider></ServerSessionContext.Provider>)
  expect(await screen.findByRole("heading", { level: 1, name: "Playbook" })).toBeTruthy()
}

describe("merging approved entries", () => {
  it("adds a new question after the preset and an answer under a reused question", () => {
    const reused = { ...approved, id: "60606060-6060-4060-8060-606060606060", communityId: ASU_PLAYBOOK[0].id, answer: "Start the paperwork early." }
    const list = mergeCommunity([reused, approved])
    expect(list).toHaveLength(ASU_PLAYBOOK.length + 1)
    expect(list.at(-1)).toMatchObject({ id: sharedQuestionId(approved.id), text: approved.question, answers: [{ from: "club", kind: "experience" }] })
    expect(list[0].answers.at(-1)).toMatchObject({ id: reused.id, text: "Start the paperwork early.", from: "club" })
    expect(ASU_PLAYBOOK[0].answers.some(a => a.id === reused.id)).toBe(false)
  })
})

describe("the community library with the server", () => {
  it("opens an approved question from an Ask source link after the community catalog loads", async () => {
    const questionId = sharedQuestionId(approved.id)
    await open({ ...seedDemo(undefined, "v2"), viewerId: "alex" }, fakeClient(), questionId)
    expect(await screen.findByText(approved.answer, { exact: false })).toBeTruthy()
    expect(screen.getByRole("button", { name: new RegExp(approved.question.slice(0, -1)), expanded: true })).toBeTruthy()
    expect(window.location.hash).toBe("#/playbook")
  })
  it("shows an approved club answer in Our community as from an ASU club", async () => {
    const client = fakeClient()
    await open({ ...seedDemo(undefined, "v2"), viewerId: "alex" }, client)
    fireEvent.change(screen.getByTestId("pb-scope"), { target: { value: "community" } })
    await waitFor(() => expect(client.overview).toHaveBeenCalled())
    fireEvent.click(within(screen.getByTestId("pb-cats")).getByRole("button", { name: "Venues & registration" }))
    for (let more = screen.queryByRole("button", { name: /^Show \d+ more$/ }); more; more = screen.queryByRole("button", { name: /^Show \d+ more$/ })) fireEvent.click(more)
    const row = await waitFor(() => {
      const found = screen.getAllByTestId("pb-community-question").find(item => item.dataset.questionId === sharedQuestionId(approved.id))
      expect(found).toBeTruthy()
      return found as HTMLElement
    })
    fireEvent.click(within(row).getByRole("button", { expanded: false }))
    expect(within(row).getByTestId("pb-community-answer").textContent).toContain("An ASU club")
    expect(screen.queryByTestId("pb-review-open")).toBeNull()
  })

  it("sends the President's marked answer for review and shows its status", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    let s: DemoState = { ...seedDemo(undefined, "v2"), viewerId: "alex" }
    s = changePlaybook(s, { kind: "addQuestion", id: "q-new", text: "When should we book a room for a workshop?", category: "venues", roleIds: "all" })
    s = changePlaybook(s, { kind: "addAnswer", id: "a-new", questionId: "q-new", answerKind: "experience", text: "Two weeks before the sign-up link.", submit: true })
    const client = fakeClient()
    await open(s, client)
    await act(async () => { await vi.advanceTimersByTimeAsync(SUBMIT_DELAY_MS + 50) })
    expect(client.submit).toHaveBeenCalledWith("a-new")
    expect(client.submit).toHaveBeenCalledTimes(1)
  })

  it("lets a community admin approve a waiting submission", async () => {
    const client = fakeClient({ admin: true, review: [{ id: "70707070-7070-4070-8070-707070707070", clubName: "Fictional Club", category: "food",
      question: "Who pays for pizza at a joint event?", answer: "Split it by headcount and agree in writing first.", submittedOn: "2026-12-12" }] })
    await open({ ...seedDemo(undefined, "v2"), viewerId: "jordan" }, client)
    const button = await screen.findByTestId("pb-review-open")
    expect(button.textContent).toBe("Review submissions (1)")
    fireEvent.click(button)
    const item = await screen.findByTestId("pb-review-item")
    expect(item.textContent).toContain("Fictional Club")
    await act(async () => { fireEvent.click(within(item).getByRole("button", { name: "Approve" })) })
    expect(client.review).toHaveBeenCalledWith("70707070-7070-4070-8070-707070707070", "approve")
    expect(await screen.findByText("Nothing is waiting for review.")).toBeTruthy()
  })
})
