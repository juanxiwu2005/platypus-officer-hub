import { Worker } from "node:worker_threads"
import "./playbookImportParser.cjs"
import { IMPORT_TEXT_CHARACTERS } from "../../src/server/playbookImport/contract.ts"
import { ImportProblem, type Original } from "../../src/server/playbookImport/handler.ts"

interface DocumentSection { label: string; text: string }

export async function documentSections(original: Original): Promise<DocumentSection[]> {
  if (original.mime === "text/plain") return [{ label: "Handoff text", text: new TextDecoder("utf-8", { fatal: true }).decode(original.bytes) }]
  return new Promise((fulfill, reject) => {
    let worker: Worker
    try {
      worker = new Worker(new URL("../lib/playbookImportParser.cjs", import.meta.url), {
        workerData: { playbookParser: true, mime: original.mime, original: original.bytes, maximum: IMPORT_TEXT_CHARACTERS },
        resourceLimits: { maxOldGenerationSizeMb: 96, maxYoungGenerationSizeMb: 24, stackSizeMb: 4 },
        stdout: true, stderr: true,
      })
    } catch {
      reject(new ImportProblem("Document extraction is unavailable. Paste the text or try again later."))
      return
    }
    const timer = setTimeout(() => finish(null, "Document extraction timed out. Use a smaller document or paste its text."), 12_000)
    function finish(sections: DocumentSection[] | null, error?: string) {
      clearTimeout(timer)
      void worker.terminate()
      if (sections) fulfill(sections)
      else reject(new ImportProblem(error || "This file could not be read. Paste its text or upload a fresh copy."))
    }
    worker.once("message", (result: { sections?: DocumentSection[]; error?: string }) => finish(result.sections ?? null, result.error))
    worker.once("error", () => finish(null))
    worker.once("exit", () => finish(null))
  })
}
