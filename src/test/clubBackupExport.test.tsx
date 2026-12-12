import { afterEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, render, screen, waitFor } from "@testing-library/react"
import { seedDemo } from "../data/seed"
import { StoreProvider, useStore, type RemoteStore } from "../data/store"
import type { ClubExportReader } from "../server/clubExportContracts"

// Preview 24 (2026-12-12): in server mode a club lead's "Export my data" downloads one file with the whole club and their own data.
afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear() })

function setup(viewerId: string, reader?: () => ClubExportReader) {
  const blobs: Blob[] = [], names: string[] = []
  vi.spyOn(URL, "createObjectURL").mockImplementation(b => { blobs.push(b as Blob); return "blob:test" })
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined)
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download) })
  const remote: RemoteStore = {
    ownPersonId: viewerId, send: vi.fn(), confirm: vi.fn(async () => true), confirmPlan: vi.fn(async () => true),
    attach: () => () => {}, ...(reader ? { openClubExport: vi.fn(reader) } : {}),
  }
  let api!: ReturnType<typeof useStore>
  const Probe = () => { api = useStore(); return null }
  render(<StoreProvider initial={{ ...seedDemo("2026-10-22"), viewerId }} remote={remote}><Probe /></StoreProvider>)
  return { blobs, names, remote, exportData: () => act(() => api.exportData()) }
}

const clubReader = (pages: number): ClubExportReader => ({
  first: async () => ({ ok: true, export: { format: "platypus-club-export", state: { people: [] }, history: {
    complete: pages === 0, entries: [{ at: "2026-12-01T00:00:00Z", kind: "club_created", personId: "alex", detail: {} }], next: pages ? 1 : null,
  } } }),
  page: async offset => ({ ok: true, entries: [{ at: `2026-12-0${offset + 1}T00:00:00Z`, kind: "actions_saved", personId: "maya", detail: { actions: ["saveProfile"] } }],
    next: offset < pages ? offset + 1 : null }),
})

describe("club lead backup download", () => {
  it("a lead gets one file with the whole club, every history page and the personal export", async () => {
    const { blobs, names, exportData } = setup("alex", () => clubReader(2))
    exportData()
    await waitFor(() => expect(blobs).toHaveLength(1))
    expect(names[0]).toMatch(/^platypus-club-backup-\d{4}-\d{2}-\d{2}\.json$/)
    const file = JSON.parse(await blobs[0].text())
    expect(file.format).toBe("platypus-club-backup")
    expect(file.club).toMatchObject({ format: "platypus-club-export", history: { complete: true, count: 3 } })
    expect(file.club.history.entries.map((e: { kind: string }) => e.kind)).toEqual(["club_created", "actions_saved", "actions_saved"])
    expect(file.personal).toMatchObject({ format: "platypus-personal-export", profile: { id: "alex" } })
  })

  it("falls back to the personal file and says so when the club part cannot be read", async () => {
    const { blobs, names, exportData } = setup("alex", () => ({ ...clubReader(0), first: async () => { throw new Error("offline") } }))
    exportData()
    await waitFor(() => expect(blobs).toHaveLength(1))
    expect(names[0]).toMatch(/^platypus-personal-/)
    expect(JSON.parse(await blobs[0].text()).format).toBe("platypus-personal-export")
    expect((await screen.findByText(/The club backup could not be read/)).textContent).toContain("only your own data")
  })

  it("an officer who is not a lead keeps the personal export, and the club is never asked for", async () => {
    const { blobs, names, remote, exportData } = setup("maya", () => clubReader(0))
    exportData()
    await waitFor(() => expect(blobs).toHaveLength(1))
    expect(names[0]).toMatch(/^platypus-personal-/)
    expect(remote.openClubExport).not.toHaveBeenCalled()
  })
})
