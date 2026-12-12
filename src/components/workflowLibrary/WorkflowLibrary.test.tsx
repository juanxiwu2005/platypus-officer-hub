// @vitest-environment jsdom
import { webcrypto } from "node:crypto"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ensureWorkflowPresetTeams } from "../../data/workflowTeamDefaults"
import { getWorkflowTemplate, STANDARD_WORKFLOW_TEMPLATE_ID } from "../../data/workflowTemplates"
import { seedDemo } from "../../data/seed"
import { reducer, StoreProvider, type Action, type RemoteStore } from "../../data/store"
import type { DemoState } from "../../data/types"
import { SettingsDraftRecovery, tabSettingsDrafts } from "../settings/draftRecovery"
import WorkflowLibrary from "./WorkflowLibrary"

vi.mock("../workflowBuilder/WorkflowBuilder", () => ({ WorkflowBuilder: () => null }))
beforeEach(() => vi.stubGlobal("crypto", webcrypto))
afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear(); vi.unstubAllGlobals() })

type SaveDraft = Extract<Action, { type: "saveWorkflowTemplateDraft" }>

function editor() {
  const initial = ensureWorkflowPresetTeams(seedDemo(undefined, "v2"))
  let current = initial
  let show: ((state: DemoState) => void) | undefined
  const writes: { action: SaveDraft; reply: (accepted: boolean, next?: DemoState) => void }[] = []
  const remote: RemoteStore = {
    ownPersonId: initial.viewerId,
    attach: apply => { show = apply; return () => { show = undefined } },
    send: () => { throw new Error("Shared autosave must await confirmation.") },
    confirmPlan: async () => false,
    confirm: action => new Promise(resolve => {
      if (action.type !== "saveWorkflowTemplateDraft") throw new Error("Unexpected write")
      writes.push({ action, reply: (accepted, next) => {
        current = next ?? (accepted ? reducer(current, action) : current)
        show?.(current)
        resolve(accepted)
      } })
    }),
  }
  const recovery = tabSettingsDrafts({ accountId: "fictional-account", clubId: "fictional-club", personId: initial.viewerId }, () => true)
  const open = () => render(<SettingsDraftRecovery.Provider value={recovery}><StoreProvider initial={current} remote={remote}><WorkflowLibrary /></StoreProvider></SettingsDraftRecovery.Provider>)
  const name = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Workflow name" })
  const type = (value: string) => fireEvent.change(name(), { target: { value } })
  const otherDraft = (basedOn: SaveDraft, name = "Different tab's change") => reducer(current, { ...basedOn, draft: { ...basedOn.draft, name } })
  const receive = (next: DemoState) => { act(() => { current = next; show?.(current) }) }
  const settle = async (index: number, accepted: boolean, next?: DemoState) => { await act(async () => writes[index].reply(accepted, next)) }
  return { open, name, type, otherDraft, receive, settle, writes, recovery, state: () => current }
}

describe("shared workflow draft editor", () => {
  it("serializes rapid edits against the acknowledged draft and only says saved after the server accepts", async () => {
    const session = editor()
    session.open()
    session.type("First local edit")
    await waitFor(() => expect(session.writes).toHaveLength(1))
    expect(session.writes[0].action.expected).toEqual({ version: 1, digest: null })
    expect(screen.getByRole("status").textContent).toBe("Saving draft…")
    session.type("Newer text while waiting")
    expect(session.writes).toHaveLength(1)

    await session.settle(0, true)
    expect(session.name().value).toBe("Newer text while waiting")
    expect(screen.getByRole("status").textContent).toBe("Saving draft…")
    await waitFor(() => expect(session.writes).toHaveLength(2))
    expect(session.writes[1].action).toMatchObject({ draft: { name: "Newer text while waiting" }, expected: { version: 1, digest: expect.stringMatching(/^[a-f0-9]{64}$/) } })
    await session.settle(1, true)
    expect(screen.getByRole("status").textContent).toBe("Draft saved")
    expect(session.recovery.read(`workflow:${STANDARD_WORKFLOW_TEMPLATE_ID}`)).toBeNull()
  })

  it("keeps newer local text when a retry receipt returns someone else's draft and only replaces after confirmation", async () => {
    const session = editor()
    const firstEditor = session.open()
    session.type("First local edit")
    await waitFor(() => expect(session.writes).toHaveLength(1))
    session.type("Keep my latest text")
    await session.settle(0, true, session.otherDraft(session.writes[0].action))
    expect(screen.getByRole("alert").textContent).toContain("shared workflow changed")
    expect(session.name().value).toBe("Keep my latest text")
    expect(getWorkflowTemplate(session.state(), STANDARD_WORKFLOW_TEMPLATE_ID)?.draft?.name).toBe("Different tab's change")

    firstEditor.unmount()
    session.open()
    expect(session.name().value).toBe("Keep my latest text")
    expect(session.writes).toHaveLength(1)
    const offerReplace = () => fireEvent.click(screen.getByRole("button", { name: "Replace shared draft" }))
    const confirmReplace = () => fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Replace shared draft" }))
    offerReplace()
    session.receive(session.otherDraft(session.writes[0].action, "Changed during confirmation"))
    confirmReplace()
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("shared workflow changed"))
    expect(session.writes).toHaveLength(1)
    expect(session.name().value).toBe("Keep my latest text")
    offerReplace()
    confirmReplace()
    await waitFor(() => expect(session.writes).toHaveLength(2))
    expect(session.writes[1].action).toMatchObject({ draft: { name: "Keep my latest text" }, expected: { digest: expect.stringMatching(/^[a-f0-9]{64}$/) } })
    await session.settle(1, true)
    expect(screen.queryByRole("alert")).toBeNull()
    expect(session.name().value).toBe("Keep my latest text")
  })

  it("keeps a revert as a recoverable edit if the previous autosave is still in flight", async () => {
    const session = editor()
    const firstEditor = session.open()
    const original = session.name().value
    session.type("Pending change")
    await waitFor(() => expect(session.writes).toHaveLength(1))
    session.type(original)
    expect(session.recovery.read(`workflow:${STANDARD_WORKFLOW_TEMPLATE_ID}`)?.value).toMatchObject({ name: original })
    firstEditor.unmount()
    await session.settle(0, true)
    expect(getWorkflowTemplate(session.state(), STANDARD_WORKFLOW_TEMPLATE_ID)?.draft?.name).toBe("Pending change")
    session.open()
    expect(session.name().value).toBe(original)
    expect(screen.getByRole("alert").textContent).toContain("edits that have not been saved")
  })
})

describe("draft versus saved version hint", () => {
  // Juanxi 2026-12-11: events looked different from Settings because the Settings edits were an unsaved draft.
  it("says plainly when the page shows a draft that new events do not use yet", async () => {
    const session = editor()
    session.open()
    expect(screen.queryByTestId("workflow-draft-not-used")).toBeNull()
    expect(screen.getByText(/^New events use the last saved version \(Version 1\)\. This page shows that version\.$/)).toBeTruthy()
    session.type("Fictional renamed workflow")
    expect(screen.getByTestId("workflow-draft-not-used").textContent).toBe("New events use the last saved version (Version 1). The changes shown here are a draft: new events will not use them until you Save version.")
    await waitFor(() => expect(session.writes.length).toBe(1))
    await session.settle(0, true)
    expect(getWorkflowTemplate(session.state(), STANDARD_WORKFLOW_TEMPLATE_ID)?.draft?.name).toBe("Fictional renamed workflow")
    expect(screen.getByTestId("workflow-draft-not-used")).toBeTruthy()
  })
})
