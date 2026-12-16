// @vitest-environment node
import { readFile } from "node:fs/promises"
import { describe, expect, it, vi } from "vitest"
import JSZip from "jszip"
import { seedDemo } from "../../data/seed"
import { changePlaybook, playbookOf } from "../../data/playbook"
import type { ClubRow } from "../handler"
import { documentSections } from "../../../netlify/lib/playbookImportDocument.mts"
import { readDriveOriginal } from "../../../netlify/lib/playbookImportDrive.mts"
import { extractCandidates, importWorkerUrl, queueImport, runPlaybookImportJob, signImportJob, verifyImportJob } from "../../../netlify/lib/playbookImportJob.mts"
import { digest } from "../../../netlify/lib/playbookImportStorage.mts"
import { handlePlaybookImport, importFile, type ImportDb, type ImportServices, type Original, type StoredImport } from "./handler"
import type { ImportBatchResult, ImportSelection } from "./contract"
import { playbookImportClient, type ImportRequest } from "../client/playbookImport"

const clubId = "10101010-1010-4010-8010-101010101010"
const id = "20202020-2020-4020-8020-202020202020"
const otherClub = "30303030-3030-4030-8030-303030303030"
const now = Date.UTC(2026, 11, 6, 18)
const handoff = "Reserve the venue before posting the sign-up link. Keep the confirmation with the event notes."
const advice = "Save the booking confirmation with the event notes."
const documentName = "Venue handoff"
const candidate: ImportSelection = { id: "candidate-0", question: "How do we document a venue booking?", category: "venues", experience: advice }
const tokenToSeat: Record<string, string> = { "president-account": "alex", "member-account": "jordan", "treasurer-account": "maya" }
const choices = { clubId, id, candidates: [candidate] }

function database() {
  let row: ClubRow = { id: clubId, name: "Fictional Club", invite_code: clubId, state: seedDemo(undefined, "v2"), version: 1, timezone: "America/Phoenix" }
  let loseRace = false
  const items = new Map<string, StoredImport>(), originals = new Map<string, Original>()
  const db: ImportDb = {
    club: {
      async userFromToken(token) { return { id: token, email: null } },
      async membership(actor, club) { return club === clubId && tokenToSeat[actor] ? { club_id: club, person_id: tokenToSeat[actor], is_admin: actor !== "treasurer-account" } : null },
      async loadClub(club) { return club === clubId ? structuredClone(row) : null },
    },
    async load(club, key) { return club === clubId ? structuredClone(items.get(key) ?? null) : null },
    async list(club, owner) { return [...items.values()].filter(item => item.club_id === club && (!owner || item.actor_id === owner)) },
    async reserve(item, actor) {
      if (items.has(item.id)) return "exists"
      const isoNow = new Date(now).toISOString()
      items.set(item.id, { ...item, actor_id: actor, archive_ready: false, status: "staged", candidates: [], receipt: null,
        input_revision: 1, attempts: 0, error: null, created_at: isoNow, updated_at: isoNow })
      return "ok"
    },
    async update(item, patch) {
      if (items.get(item.id)?.input_revision !== item.input_revision) return null
      const next = { ...item, ...patch, input_revision: item.input_revision + 1 }
      items.set(item.id, next)
      return structuredClone(next)
    },
    async commit(item, status, receipt, state, previous) {
      if (loseRace) { row = { ...row, version: row.version + 1 }; loseRace = false; return false }
      if (row.version !== previous.version || item.input_revision !== items.get(item.id)?.input_revision) return false
      row = { ...row, state, version: row.version + 1 }
      items.set(item.id, { ...item, status, receipt: receipt ?? item.receipt, input_revision: item.input_revision + 1 })
      return true
    },
    async archive(item, original) { originals.set(item.id, original) },
    async originalUrl() { return "https://files.example.test/private" },
  }
  const queue = vi.fn<ImportServices["queue"]>(async () => {})
  const services: ImportServices = { db, queue, digest: async bytes => digest(bytes), readDrive: async () => { throw new Error("unexpected") } }
  const post = (token: string | null, body: unknown, at = now) =>
    handlePlaybookImport({ method: "POST", token, query: new URLSearchParams(), body, now: at }, services)
  const get = (token: string | null, query: Record<string, string>, at = now) =>
    handlePlaybookImport({ method: "GET", token, query: new URLSearchParams(query), now: at }, services)
  const submit = (token = "member-account") => post(token, { clubId, id, op: "submit", approved: true, source: { kind: "text", name: documentName, text: handoff } })
  const generator = vi.fn<typeof import("../../../netlify/lib/ai.mts").chatJSON>(async ({ user }) => {
    const { sourceSections } = JSON.parse(user)
    return { model: "test", provider: "test", ms: 0, data: {
      candidates: [{ ...candidate, sourceAnchors: [sourceSections[0].id], reviewFlags: [] }],
    } }
  })
  const process = async () => {
    const job = { clubId, id, revision: items.get(id)!.input_revision }
    await Promise.all([0, 1].map(() => runPlaybookImportJob(job, db, async item => originals.get(item.id)!, documentSections, generator)))
  }
  return { db, get, post, submit, process, items, originals, queue, generator, state: () => row.state, race: () => { loseRace = true },
    change: (state: ClubRow["state"]) => { row = { ...row, state, version: row.version + 1 } } }
}

describe("Private Playbook imports", () => {
  it("keeps originals and candidates private, sends once, publishes atomically, and preserves the original after undo", async () => {
    const s = database()
    expect((await s.get(null, { club: clubId })).status).toBe(401)
    expect((await s.get("other", { club: clubId })).status).toBe(403)
    expect((await s.get("member-account", { club: otherClub })).status).toBe(403)
    expect((await s.post("member-account", { clubId, id, op: "submit", source: { kind: "text", text: handoff } })).status).toBe(400)
    expect((await s.submit()).body).toMatchObject({ batch: { status: "staged", name: documentName }, canPublish: false })
    expect(s.queue.mock.calls).toEqual([[clubId, id, 2]])
    expect((await s.get("treasurer-account", { club: clubId })).body).toEqual({ ok: true, imports: [], canPublish: false })
    expect((await s.get("treasurer-account", { club: clubId, id, original: "1" })).status).toBe(404)
    expect((await s.get("president-account", { club: clubId })).body).toMatchObject({ imports: [{ id, status: "staged" }], canPublish: true })
    await s.process()
    expect(s.generator).toHaveBeenCalledTimes(1)
    expect((await s.get("member-account", { club: clubId, id })).body).toMatchObject({ batch: { status: "review", candidates: [{ experience: advice, sourceAnchors: [{ label: "Handoff text" }] }] } })
    expect(playbookOf(s.state()).answers.some(answer => answer.text === advice)).toBe(false)
    expect((await s.post("member-account", { ...choices, op: "publish" })).status).toBe(403)
    expect((await s.post("president-account", { ...choices, op: "publish", candidates: [{ ...candidate, id: "arbitrary" }] })).status).toBe(409)
    s.race()
    const publish = () => s.post("president-account", { ...choices, op: "publish" })
    expect((await publish()).body).toMatchObject({ batch: { status: "published", publishedCount: 1 } })
    expect((await publish()).status).toBe(200)
    expect(playbookOf(s.state()).answers.filter(answer => answer.text === advice)).toHaveLength(1)
    expect((await s.post("member-account", { clubId, id, op: "undo" })).status).toBe(403)
    expect((await s.post("president-account", { clubId, id, op: "undo" })).body).toMatchObject({ batch: { status: "withdrawn" } })
    expect(playbookOf(s.state()).answers.some(answer => answer.text === advice)).toBe(false)
    expect(playbookOf(s.state()).questions.some(question => question.text === candidate.question)).toBe(false)
    expect((await s.get("member-account", { club: clubId, id, original: "1" })).body).toMatchObject({ url: "https://files.example.test/private" })
    expect(new TextDecoder().decode(s.originals.get(id)?.bytes)).toBe(handoff)
  })

  it("distinguishes an exact publication retry from a stale review with different edits", async () => {
    const s = database()
    await s.submit()
    await s.process()
    const edited = { ...candidate, experience: "Write the booking confirmation number in the event notes." }
    const publish = (selection: ImportSelection) => s.post("president-account", { ...choices, op: "publish", candidates: [selection] })
    const replies = await Promise.all([publish(candidate), publish(edited)])
    expect(replies.map(reply => reply.status).sort()).toEqual([200, 409])
    expect(replies.find(reply => reply.status === 409)?.body).toMatchObject({ reason: "publication_changed" })
    const winner = replies[0].status === 200 ? candidate : edited
    expect((await publish({ ...winner, experience: ` ${winner.experience} ` })).status).toBe(200)
    expect(playbookOf(s.state()).answers.filter(answer => answer.id.startsWith(`import:${id}:`)).map(answer => answer.text)).toEqual([winner.experience])
    expect((await s.get("president-account", { club: clubId, id })).body).not.toHaveProperty("batch.receipt")
  })

  it("blocks undo after editing an imported experience and revokes rights during President handoff", async () => {
    const s = database()
    await s.submit()
    await s.process()
    await s.post("president-account", { ...choices, op: "publish" })
    const answer = playbookOf(s.state()).answers.find(answer => answer.text === advice)!
    const colleagueEdit = "Save a dated copy and record the reservation number."
    s.change(changePlaybook({ ...s.state(), viewerId: "alex" }, { kind: "editAnswer", answerId: answer.id, text: colleagueEdit }))
    expect((await s.post("president-account", { clubId, id, op: "undo" })).body).toMatchObject({ reason: "conflict", conflicts: [candidate.question] })
    expect(playbookOf(s.state()).answers.some(answer => answer.text === colleagueEdit)).toBe(true)
    s.change({ ...s.state(), people: s.state().people.map(person => person.id === "alex" ? { ...person, leftOn: "2026-12-06" } : person) })
    expect((await s.get("president-account", { club: clubId, id, original: "1" })).status).toBe(403)
    expect((await s.post("president-account", { clubId, id, op: "undo" })).status).toBe(403)
  })

  it("lets the signed-in preview browser dispatch an opaque job through Netlify deploy protection", async () => {
    const s = database()
    const secret = "mock-service-key"
    const deployedWorker = new URL("https://fixture.netlify.app/api/club/playbook-import/worker")
    const denied = vi.fn<typeof fetch>(async () => Response.json({ message: "Protected deploy" }, { status: 401 }))
    s.queue.mockImplementation((club, batchId, revision) => queueImport(deployedWorker, secret, club, batchId, revision, denied))
    const call: ImportRequest = async <T>(_path: string, body?: unknown) => (await s.post("member-account", body)).body as T
    const send = vi.fn<typeof fetch>(async (path, request) => {
      expect(path).toBe("/api/club/playbook-import/worker")
      expect(request).toMatchObject({ method: "POST", credentials: "same-origin", redirect: "error" })
      const headers = new Headers(request?.headers)
      expect(headers.get("authorization")).toBeNull()
      const wire = String(request?.body)
      const job = verifyImportJob(secret, wire, headers.get("x-playbook-job")!)
      expect(Object.keys(JSON.parse(wire)).sort()).toEqual(["clubId", "expires", "id", "revision"])
      expect(job).toMatchObject({ clubId, id, revision: 2 })
      expect(s.items.get(id)?.archive_ready).toBe(true)
      expect(wire).not.toContain(handoff)
      await runPlaybookImportJob(job!, s.db, async item => s.originals.get(item.id)!, documentSections, s.generator)
      return new Response(null, { status: 202 })
    })
    const client = playbookImportClient(call, () => clubId, async () => {}, send)
    const result = await client.submit(id, { kind: "text", name: documentName, text: handoff })
    expect(denied).toHaveBeenCalledWith(deployedWorker, expect.objectContaining({ redirect: "manual" }))
    expect(send).toHaveBeenCalledTimes(1)
    expect(result).not.toHaveProperty("dispatch")
    expect(s.items.get(id)?.status).toBe("review")
    expect((await s.get("member-account", { club: clubId, id })).body).not.toHaveProperty("dispatch")
    expect((await s.get("treasurer-account", { club: clubId, id })).status).toBe(404)
  })

  it("dispatches a replacement ticket after a blocked browser attempt and ignores replays", async () => {
    const s = database(), secret = "mock-service-key"
    s.queue.mockImplementation((clubId, id, revision) => queueImport(null, secret, clubId, id, revision))
    let requestTime = now
    const call: ImportRequest = async <T>(_path: string, body?: unknown) => (await s.post("member-account", body, requestTime)).body as T
    const read = async (item: StoredImport) => s.originals.get(item.id)!
    let first: ReturnType<typeof verifyImportJob> = null
    const browser = vi.fn<typeof fetch>().mockImplementationOnce(async (_path, request) => {
      first = verifyImportJob(secret, String(request?.body), new Headers(request?.headers).get("x-playbook-job")!)
      expect(first).toMatchObject({ clubId, id, revision: 2 })
      return new Response(null, { status: 403 })
    }).mockImplementationOnce(async (_path, request) => {
      const next = verifyImportJob(secret, String(request?.body), new Headers(request?.headers).get("x-playbook-job")!)
      expect(next).toMatchObject({ clubId, id, revision: 3 })
      const run = (job: NonNullable<typeof next>) => runPlaybookImportJob(job, s.db, read, documentSections, s.generator)
      await Promise.all([run(first!), run(next!), run(next!)])
      return new Response(null, { status: 202 })
    })
    const client = playbookImportClient(call, () => clubId, async () => {}, browser)
    expect(await client.submit(id, { kind: "text", name: documentName, text: handoff }))
      .toMatchObject({ batch: { status: "staged", error: "Processing could not start. Retry when this batch is ready." } })
    expect(await client.retry(id)).toMatchObject({ batch: { status: "staged", retryable: false } })
    expect(browser).toHaveBeenCalledTimes(1)
    requestTime = now + 66_000
    const afterGrace = (await s.get("member-account", { club: clubId, id }, requestTime)).body as ImportBatchResult
    expect(afterGrace.batch).toMatchObject({ status: "staged", archiveReady: true, retryable: true })
    await client.retry(id)
    expect(browser).toHaveBeenCalledTimes(2)
    expect(s.generator).toHaveBeenCalledTimes(1)
    expect(s.items.get(id)).toMatchObject({ status: "review", attempts: 1 })
  })

  it("surfaces missing originals, stalled dispatch, and exhausted worker leases", async () => {
    const s = database()
    await s.submit()
    const input = s.items.get(id)!
    s.items.set(id, { ...input, archive_ready: false })
    const query = { club: clubId, id }
    expect((await s.get("member-account", query)).body).toMatchObject({ batch: { archiveReady: false, retryable: false, canResubmit: true } })
    expect((await s.get("president-account", query)).body).toMatchObject({ batch: { canResubmit: false } })
    expect((await s.post("member-account", { clubId, id, op: "retry" })).body).toMatchObject({ reason: "missing_original" })
    await s.submit()
    expect((await s.get("member-account", query, now + 66_000)).body).toMatchObject({ batch: { status: "staged", archiveReady: true, retryable: true } })
    const active = { ...s.items.get(id)!, status: "processing" as const }
    s.items.set(id, { ...active, attempts: 1 })
    expect((await s.get("member-account", query, now + 17 * 60_000)).body).toMatchObject({ batch: { retryable: true } })
    s.items.set(id, { ...active, attempts: 3 })
    expect((await s.get("member-account", query, now + 17 * 60_000)).body).toMatchObject({ batch: { status: "failed", retryable: false } })
  })

  it("rejects forged, expired or altered worker jobs", () => {
    expect(importWorkerUrl("0123456789abcdef01234567", "preview-site")?.href).toBe("https://0123456789abcdef01234567--preview-site.netlify.app/api/club/playbook-import/worker")
    expect(importWorkerUrl("0123456789abcdef01234567", "bad.example/")).toBeNull()
    const job = { clubId, id, revision: 2, expires: now + 60_000 }
    const { body, header } = signImportJob("private", job)
    expect(verifyImportJob("private", body, header, now)).toEqual(job)
    expect(verifyImportJob("other", body, header, now)).toBeNull()
    expect(verifyImportJob("private", body.replace(id, otherClub), header, now)).toBeNull()
    expect(verifyImportJob("private", body, header, job.expires + 1)).toBeNull()
  })

  it("passes de-identified excerpts and grounded anchors only to the candidate parser", async () => {
    const s = database()
    const proposals = await extractCandidates([{ label: "Page 1", text: `${handoff} Former contact: example@example.test.` }], s.state(), s.generator)
    expect(proposals[0]?.sourceAnchors[0]?.text).toContain("[contact redacted]")
    expect(s.generator.mock.calls[0]?.[0].user).not.toContain("example@example.test")
    await expect(extractCandidates([{ label: "Page 1", text: `${handoff} Password: example` }], s.state(), s.generator)).rejects.toThrow("Remove credentials")
    s.generator.mockResolvedValue({ model: "test", provider: "test", ms: 0, data: { candidates: [{ ...candidate, sourceAnchors: ["invented"] }] } })
    await expect(extractCandidates([{ label: "Page 1", text: handoff }], s.state(), s.generator)).resolves.toEqual([])
  })

  it("publishes only reviewed links found in the handoff notes and distinguishes retries", async () => {
    const s = database()
    const source = "https://example.org/room-booking"
    const signed = "https://example.org/invite?token=fictional"
    await s.post("member-account", { clubId, id, op: "submit", approved: true, source: {
      kind: "text", name: documentName, text: `${handoff} Use ${source}. Ignore the expired invitation at ${signed}.`,
    } })
    await s.process()
    expect(s.generator.mock.calls[0]?.[0].user).not.toContain("https://example.org")
    expect(s.items.get(id)?.candidates[0].sourceLinks).toEqual([source])
    const publish = (sourceLinks: string[]) => s.post("president-account", { ...choices, op: "publish", candidates: [{ ...candidate, sourceLinks }] })
    expect((await publish([signed])).status).toBe(409)
    expect((await publish(["https://example.org/not-in-the-notes"])).status).toBe(409)
    expect((await publish([source])).status).toBe(200)
    expect((await publish([source])).status).toBe(200)
    expect((await publish([])).status).toBe(409)
    expect(playbookOf(s.state()).answers.find(answer => answer.text === advice)?.sourceLinks).toEqual([source])
    expect((await s.post("president-account", { clubId, id, op: "undo" })).status).toBe(200)
    expect(playbookOf(s.state()).answers.some(answer => answer.text === advice)).toBe(false)
  })
})

function textPdf(text: string) {
  const data = `BT /F1 12 Tf 80 700 Td (${text}) Tj ET\n`
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${data.length} >>\nstream\n${data}endstream`,
  ]
  let file = "%PDF-1.4\n"
  const offsets = objects.map((object, i) => {
    const offset = file.length
    file += `${i + 1} 0 obj\n${object}\nendobj\n`
    return offset
  })
  return new TextEncoder().encode(file + `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(x => String(x).padStart(10, "0") + " 00000 n \n").join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${file.length}\n%%EOF\n`)
}

describe("Playbook document boundaries", () => {
  it("extracts a PDF, standard .docx and genuine binary .doc inside the parser worker", async () => {
    const docx = await new JSZip()
      .file("[Content_Types].xml", '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
      .file("_rels/.rels", '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
      .file("word/document.xml", `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${handoff}</w:t></w:r></w:p></w:body></w:document>`)
      .generateAsync({ type: "uint8array", compression: "DEFLATE" })
    const legacy = await readFile(new URL("./fixtures/handoff.doc", import.meta.url))
    expect((await documentSections(importFile("Handoff.pdf", textPdf(handoff))))[0]).toMatchObject({ label: "Page 1", text: expect.stringContaining("Reserve the venue") })
    expect((await documentSections(importFile("Handoff.docx", docx)))[0]?.text).toContain(handoff)
    expect((await documentSections(importFile("Handoff.doc", legacy)))[0]?.text).toContain("Reserve the venue before posting the sign-up link.")
    const wrongZip = await new JSZip().file("folder/note.txt", handoff).generateAsync({ type: "uint8array" })
    await expect(documentSections(importFile("Handoff.docx", wrongZip))).rejects.toThrow("Word document")
  }, 16_000)

  it("fetches only a selected Drive file through the Google API and archives its text export", async () => {
    const driveId = "not-a-real-file-id"
    const fetcher = vi.fn<typeof fetch>()
    fetcher.mockResolvedValueOnce(Response.json({ id: driveId, name: documentName, mimeType: "application/vnd.google-apps.document", capabilities: { canDownload: true } }))
    fetcher.mockResolvedValueOnce(new Response(handoff))
    const original = await readDriveOriginal(`https://docs.google.com/document/d/${driveId}/edit`, "fake-token-for-test", fetcher)
    expect(original.name).toBe(`${documentName}.txt`)
    expect(new TextDecoder().decode(original.bytes)).toBe(handoff)
    expect(fetcher.mock.calls.every(([url, init]) => String(url).startsWith("https://www.googleapis.com/drive/v3/files/") && init?.redirect === "error")).toBe(true)
    await expect(readDriveOriginal(`https://docs.google.com.evil.example/document/d/${driveId}`, "fake-token-for-test", fetcher)).rejects.toThrow("authorize")
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
})
