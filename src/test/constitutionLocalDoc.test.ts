// @vitest-environment node
import { readFileSync } from "node:fs"
import { describe, expect, it, vi } from "vitest"
import { MAX_ROLES } from "../data/structure"
import { documentSource, readDocumentFile } from "../lib/readDocument"
import { DUTY_BATCH, chunk, dutyItems, readLocally, relevantExcerpt, requestExcerpt } from "../lib/constitution"

/**
 * A check to run by hand on a real constitution that must never be committed: it reads the file with the browser's own code and
 * prints what setup would send to AI. Skipped unless CONSTITUTION_PDF names a local file:
 *   CONSTITUTION_PDF=/path/to/constitution.pdf npx vitest run src/test/constitutionLocalDoc.test.ts --reporter=verbose
 * Nothing is sent anywhere.
 */
// Node has no browser worker: use pdf.js's Node build and its worker file. Everything else is the browser code unchanged.
vi.mock("pdfjs-dist", async () => await import("pdfjs-dist/legacy/build/pdf.mjs"))
vi.mock("pdfjs-dist/build/pdf.worker.min.mjs?url", async () => ({ default: (await import("node:url")).pathToFileURL((await import("node:module")).createRequire(import.meta.url).resolve("pdfjs-dist/legacy/build/pdf.worker.mjs")).href }))

const file = process.env.CONSTITUTION_PDF
describe.skipIf(!file)("a local constitution file", () => {
  it("is read in full and fits the AI requests", async () => {
    const name = file!.split("/").pop()!
    const raw = await readDocumentFile(new File([readFileSync(file!)], name, { type: name.endsWith(".pdf") ? "application/pdf" : "text/plain" }))
    const doc = await documentSource(raw, name)
    const sent = requestExcerpt(doc.text)
    const local = readLocally(doc.text)
    const report = {
      characters: raw.length, afterRedaction: doc.text.length, sentToAi: sent.length, serverExcerpt: relevantExcerpt(sent).length,
      requestBytes: new TextEncoder().encode(JSON.stringify({ text: sent, part: "structure" })).length,
      browserReading: local.source, titles: local.roles.map(r => `${r.title} -> ${r.reportsTo ?? "(top)"}${r.duties ? "" : " (no duties found)"}`),
      requestsIfAiFindsTheseTitles: 1 + chunk(dutyItems(local), DUTY_BATCH).length,
    }
    console.log(JSON.stringify(report, null, 1))
    expect(raw.length).toBeGreaterThan(20)
    expect(report.requestBytes).toBeLessThan(64_000)                  // readJSON's limit in netlify/functions/constitution.mts
    expect(report.serverExcerpt).toBe(sent.length)                    // the server does not cut it again
    expect(1 + Math.ceil(MAX_ROLES / DUTY_BATCH)).toBeGreaterThanOrEqual(report.requestsIfAiFindsTheseTitles)
  }, 60_000)
})
