import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { seedDemo } from "../data/seed"
import { StoreProvider } from "../data/store"
import { ClubApiError } from "../server/client/api"
import { ServerSessionContext } from "../server/session"
import type { SubmissionHistoryClient, SubmissionHistoryItem } from "./contracts"
import { TaskSubmission } from "./TaskSubmission"

afterEach(cleanup)

const row = (id: string): SubmissionHistoryItem => ({
  id, authorId: "alex", details: `Fictional result ${id}`, attachmentIds: [], savedOn: "2026-12-07", ownerVersion: 0, files: [],
})

function mount(page: SubmissionHistoryClient["page"]) {
  const state = { ...seedDemo(undefined, "v2"), memberReadScope: "confirmed-view-scope" }
  const node = { ...state.nodes[0], priorSubmissionCount: 2, taskWork: {
    version: 1 as const, revision: 9, drafts: [], files: [], submissions: [row("current")],
  } }
  const client = { page, file: async () => { throw new Error("Unexpected request") } }
  render(<ServerSessionContext.Provider value={{ email: null, menu: null, submissionHistory: client }}>
    <StoreProvider initial={state}><TaskSubmission node={node} actorId={state.viewerId} readOnly /></StoreProvider>
  </ServerSessionContext.Provider>)
  return node.id
}

describe("submission history disclosure", () => {
  it("makes no request until opened, then reads and appends from the returned cursor", async () => {
    const page = vi.fn<SubmissionHistoryClient["page"]>(async input => ({
      ok: true, entries: [row(input.after ? "1" : "2")], next: input.after ? null : "2",
    }))
    const nodeId = mount(page)
    expect(page).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole("button", { name: "Submission history" }))
    await screen.findByText("Fictional result 2")
    expect(page).toHaveBeenCalledExactlyOnceWith({ nodeId, revision: 9, scope: "confirmed-view-scope", after: undefined }, expect.any(AbortSignal))
    fireEvent.click(screen.getByRole("button", { name: "Load older submissions" }))

    await screen.findByText("Fictional result 1")
    expect(screen.getByText("Fictional result 2")).toBeTruthy()
    expect(page.mock.calls[1][0].after).toBe("2")
    expect(screen.queryByRole("button", { name: "Load older submissions" })).toBeNull()
  })

  it("clears loaded results when the server invalidates the task's authorization scope", async () => {
    const page = vi.fn<SubmissionHistoryClient["page"]>(async input => {
      if (input.after) throw new ClubApiError(409, "history_changed", "Changed")
      return { ok: true, entries: [row("2")], next: "2" }
    })
    mount(page)
    fireEvent.click(screen.getByRole("button", { name: "Submission history" }))
    await screen.findByText("Fictional result 2")
    fireEvent.click(screen.getByRole("button", { name: "Load older submissions" }))
    expect((await screen.findByRole("alert")).textContent).toMatch(/access changed/)
    expect(screen.queryByText("Fictional result 2")).toBeNull()
  })
})
