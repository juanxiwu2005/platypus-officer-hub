// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { PlaybookImportActions } from "./PlaybookImport"
import { driveFileId, loadDrivePicker } from "./googleDrivePicker"
import type { ImportBatch, PlaybookImportClient } from "../../server/client/playbookImport"

vi.mock("./googleDrivePicker", async importOriginal => ({
  ...await importOriginal<typeof import("./googleDrivePicker")>(),
  driveConfigured: true,
  loadDrivePicker: vi.fn(),
}))

afterEach(cleanup)

const batch: ImportBatch = {
  id: "2b26b457-f127-4b95-8db4-db125b1d0206", name: "Operations notes", status: "review", createdOn: "2026-12-06",
  archiveReady: true, retryable: false, canResubmit: false,
  candidates: [{ id: "a", question: "When should we reserve a room?", category: "venues", experience: "Ask for the room a month ahead.",
    sourceAnchors: [{ id: "1", label: "Page 1", text: "We got a room when we asked a month early." }], reviewFlags: [] },
  { id: "b", question: "Who keeps the key?", category: "venues", experience: "Keep the key with the event lead.", sourceAnchors: [], reviewFlags: [] }],
}
const choices = { categories: [{ id: "venues", label: "Venues" }], questions: [{ id: "q-existing", label: "How do I reserve a room?" }] }

function fake(canPublish: boolean, initial: ImportBatch[] = []) {
  const result = (next: ImportBatch) => ({ ok: true as const, batch: next, canPublish })
  const imports = [...initial]
  const update = (next: ImportBatch) => {
    const index = imports.findIndex(item => item.id === next.id)
    if (index >= 0) imports[index] = next
    else imports.push(next)
    return result(next)
  }
  const client = {
    list: vi.fn<PlaybookImportClient["list"]>(async () => ({ ok: true as const, imports: [...imports], canPublish })),
    load: vi.fn(async () => result(imports[0] ?? batch)),
    submit: vi.fn<PlaybookImportClient["submit"]>(async () => update(batch)),
    retry: vi.fn(async () => update(batch)),
    publish: vi.fn<PlaybookImportClient["publish"]>(async (_id, candidates) => update({ ...batch, status: "published", publishedCount: candidates.length })),
    undo: vi.fn<PlaybookImportClient["undo"]>(async () => update({ ...batch, status: "withdrawn" })),
    original: vi.fn(async () => ({ ok: true as const, url: "https://example.org/private-download" })),
  }
  return client
}

describe("Playbook handoff import", () => {
  it("requires consent to submit and lets a member review candidates without publishing", async () => {
    const client = fake(false)
    render(<PlaybookImportActions client={client} {...choices} />)
    fireEvent.click(screen.getByRole("button", { name: "Import handoff" }))
    const dialog = within(screen.getByRole("dialog"))
    fireEvent.change(dialog.getByLabelText("Document name"), { target: { value: "Operations notes" } })
    fireEvent.change(dialog.getByLabelText("Handoff text"), { target: { value: "  Ask for the room a month early.  " } })
    const submit = dialog.getByRole<HTMLButtonElement>("button", { name: "Submit for review" })
    expect(submit.disabled).toBe(true)
    fireEvent.click(dialog.getByRole("checkbox", { name: /I have permission/ }))
    fireEvent.click(submit)
    await dialog.findByText("Your President can review and publish this import.")
    expect(client.submit).toHaveBeenCalledWith(expect.any(String), {
      kind: "text", name: "Operations notes", text: "  Ask for the room a month early.  ",
    })
    expect(dialog.queryByRole("button", { name: /Publish/ })).toBeNull()
    expect((dialog.getByLabelText("Experience") as HTMLTextAreaElement).matches(":disabled")).toBe(true)
    fireEvent.click(dialog.getByRole("button", { name: "Close" }))
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Import handoff" }))
  })

  it("publishes edited selected experiences and can undo without removing the archived original", async () => {
    const client = fake(true, [batch])
    render(<PlaybookImportActions client={client} {...choices} />)
    const openHistory = async () => {
      fireEvent.click(screen.getByRole("button", { name: "Import handoff" }))
      const dialog = within(screen.getByRole("dialog"))
      fireEvent.click(dialog.getByRole("button", { name: "Import history" }))
      fireEvent.click(await dialog.findByRole("button", { name: /Operations notes/ }))
      return dialog
    }
    const dialog = await openHistory()
    await dialog.findByLabelText("Experience")
    fireEvent.change(dialog.getByLabelText("Experience"), { target: { value: "Contact the venue four weeks in advance." } })
    fireEvent.change(dialog.getByLabelText("Playbook question"), { target: { value: "q-existing" } })
    fireEvent.click(dialog.getByRole("button", { name: /Who keeps the key/ }))
    fireEvent.click(dialog.getByRole("checkbox", { name: "Include in publication" }))
    fireEvent.click(dialog.getByRole("button", { name: "Publish 1 experience" }))
    await dialog.findByText("Published · 1 experience")
    expect(client.publish).toHaveBeenCalledWith(batch.id, [{ id: "a", question: batch.candidates[0].question,
      category: "venues", experience: "Contact the venue four weeks in advance.", questionId: "q-existing" }])
    fireEvent.click(dialog.getByRole("button", { name: "Close" }))

    fireEvent.click(await screen.findByRole("button", { name: "Undo import" }))
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Undo import" }))
    await screen.findByText(/still archived/)
    expect(client.undo).toHaveBeenCalledWith(batch.id)
    const history = await openHistory()
    await history.findByText("The private original is still archived.")
    fireEvent.click(history.getByRole("button", { name: "Get private original" }))
    expect((await history.findByRole("link", { name: "Download private original" })).getAttribute("href")).toBe("https://example.org/private-download")
  })

  it("keeps changes when the initial list answers after a publication", async () => {
    const client = fake(true)
    let finishInitial!: (result: Awaited<ReturnType<PlaybookImportClient["list"]>>) => void
    client.list.mockImplementationOnce(() => new Promise(resolve => { finishInitial = resolve }))
    render(<PlaybookImportActions client={client} {...choices} />)
    fireEvent.click(screen.getByRole("button", { name: "Import handoff" }))
    const dialog = within(screen.getByRole("dialog"))
    fireEvent.change(dialog.getByLabelText("Document name"), { target: { value: "Operations notes" } })
    fireEvent.change(dialog.getByLabelText("Handoff text"), { target: { value: "Ask for the room a month early." } })
    fireEvent.click(dialog.getByRole("checkbox", { name: /I have permission/ }))
    fireEvent.click(dialog.getByRole("button", { name: "Submit for review" }))
    await dialog.findByLabelText("Experience")
    expect(document.activeElement).toBe(dialog.getByRole("heading", { name: batch.name }))
    fireEvent.click(dialog.getByRole("button", { name: "Publish 2 experiences" }))
    await dialog.findByText("Published · 2 experiences")
    fireEvent.click(dialog.getByRole("button", { name: "Close" }))
    await screen.findByRole("button", { name: "Undo import" })
    await act(async () => finishInitial({ ok: true, imports: [], canPublish: false }))
    expect(screen.getByRole("button", { name: "Undo import" })).toBeTruthy()
  })

  it("lets the Google picker take focus and restores the submit control on cancel", async () => {
    const client = fake(false)
    let cancel!: (result: null) => void
    const selectFile = vi.fn(() => new Promise<null>(resolve => { cancel = resolve }))
    vi.mocked(loadDrivePicker).mockResolvedValue(selectFile)
    render(<PlaybookImportActions client={client} {...choices} />)
    fireEvent.click(screen.getByRole("button", { name: "Import handoff" }))
    const modal = screen.getByRole("dialog")
    const dialog = within(modal)
    fireEvent.click(dialog.getByRole("checkbox", { name: /I have permission/ }))
    fireEvent.click(dialog.getByRole("button", { name: "Google Drive link" }))
    fireEvent.change(dialog.getByLabelText("Google Drive link"), { target: { value: "https://drive.google.com/file/d/fixture_ID_001/view" } })
    const consent = dialog.getByRole<HTMLInputElement>("checkbox", { name: /I have permission/ })
    expect(consent.checked).toBe(false)
    fireEvent.click(consent)
    const submit = dialog.getByRole<HTMLButtonElement>("button", { name: "Choose file and submit" })
    await waitFor(() => expect(submit.disabled).toBe(false))
    fireEvent.click(submit)
    expect(selectFile).toHaveBeenCalledWith("fixture_ID_001")
    expect(modal.closest("[hidden]")).toBeTruthy()
    expect(fireEvent.keyDown(document, { key: "Tab" })).toBe(true)
    await act(async () => cancel(null))
    expect(modal.closest("[hidden]")).toBeNull()
    expect(document.activeElement).toBe(submit)
    expect(client.submit).not.toHaveBeenCalled()
  })

  it("reopens an unfinished upload only for its submitter and keeps the original batch ID", async () => {
    const reserved: ImportBatch = { ...batch, status: "staged", archiveReady: false, canResubmit: true, candidates: [] }
    const submitter = fake(false, [reserved])
    const view = render(<PlaybookImportActions client={submitter} {...choices} />)
    const open = async () => {
      fireEvent.click(screen.getByRole("button", { name: "Import handoff" }))
      const dialog = within(screen.getByRole("dialog"))
      fireEvent.click(dialog.getByRole("button", { name: "Import history" }))
      fireEvent.click(await dialog.findByRole("button", { name: /Operations notes/ }))
      await dialog.findByRole("status")
      return dialog
    }
    const dialog = await open()
    expect(dialog.queryByRole("button", { name: "Get private original" })).toBeNull()
    expect((dialog.getByLabelText("Document name") as HTMLInputElement).value).toBe("Operations notes")
    fireEvent.change(dialog.getByLabelText("Handoff text"), { target: { value: "Ask for the room a month early." } })
    fireEvent.click(dialog.getByRole("checkbox", { name: /I have permission/ }))
    fireEvent.click(dialog.getByRole("button", { name: "Resume import" }))
    await dialog.findByText(/Your President can review/)
    expect(submitter.submit).toHaveBeenCalledWith(reserved.id, expect.objectContaining({ kind: "text" }))

    view.unmount()
    const president = fake(true, [{ ...reserved, canResubmit: false }])
    render(<PlaybookImportActions client={president} {...choices} />)
    const other = await open()
    expect(other.getByText("Ask the original submitter to finish adding the source.")).toBeTruthy()
    expect(other.queryByRole("button", { name: "Resume import" })).toBeNull()
  })

  it("offers a retry for a stale extraction without asking for the original again", async () => {
    const client = fake(false, [{ ...batch, status: "processing", retryable: true, candidates: [] }])
    render(<PlaybookImportActions client={client} {...choices} />)
    fireEvent.click(screen.getByRole("button", { name: "Import handoff" }))
    const dialog = within(screen.getByRole("dialog"))
    fireEvent.click(dialog.getByRole("button", { name: "Import history" }))
    fireEvent.click(await dialog.findByRole("button", { name: /Operations notes/ }))
    fireEvent.click(await dialog.findByRole("button", { name: "Try reading again" }))
    await dialog.findByText(/Your President can review/)
    expect(client.retry).toHaveBeenCalledWith(batch.id)
    expect(client.submit).not.toHaveBeenCalled()
  })

  it("accepts document links from Google's known file hosts only", () => {
    expect(driveFileId("https://docs.google.com/document/d/fixture_ID_001/edit")).toBe("fixture_ID_001")
    expect(driveFileId("https://drive.google.com/open?id=fixture_ID_001")).toBe("fixture_ID_001")
    expect(driveFileId("https://drive.google.com.example.org/file/d/fixture_ID_001/view")).toBeNull()
    expect(driveFileId("https://drive.google.com/drive/folders/fixture_ID_001")).toBeNull()
    expect(driveFileId("https://name@drive.google.com/file/d/fixture_ID_001/view")).toBeNull()
  })
})
