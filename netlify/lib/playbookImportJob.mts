import { createHmac, timingSafeEqual } from "node:crypto"
import type { ImportAnchor, ImportCandidate, ImportDispatchTicket } from "../../src/server/playbookImport/contract.ts"
import { IMPORT_MAX_CANDIDATES, IMPORT_TEXT_CHARACTERS } from "../../src/server/playbookImport/contract.ts"
import { IMPORT_ID, IMPORT_MAX_ATTEMPTS, ImportProblem, type ImportDb, type Original, type StoredImport } from "../../src/server/playbookImport/handler.ts"
import { IMPORT_PROMPT_VERSION, IMPORT_SYSTEM_PROMPT, importCandidates, importTextProblem, safeImportText } from "../../src/server/playbookImport/model.ts"
import { playbookOf } from "../../src/data/playbook.ts"
import type { DemoState } from "../../src/data/types.ts"
import { hideHandoffUrls } from "../../src/lib/playbookSourceLinks.ts"
import { chatJSON, getConfig, isAirPreset, isConfigured } from "./ai.mts"

interface Job { clubId: string; id: string; revision: number; expires: number }
interface TextSection { label: string; text: string }

const signature = (secret: string, body: string) => createHmac("sha256", secret).update("playbook-import-worker-v1\n").update(body).digest()
const validJob = (job: Partial<Job>, now: number): job is Job =>
  typeof job.clubId === "string" && IMPORT_ID.test(job.clubId) && typeof job.id === "string" && IMPORT_ID.test(job.id)
  && typeof job.revision === "number" && Number.isSafeInteger(job.revision) && job.revision >= 1 && job.revision <= 100
  && typeof job.expires === "number" && Number.isSafeInteger(job.expires) && job.expires >= now && job.expires <= now + 60_000

export function signImportJob(secret: string, job: Job): ImportDispatchTicket {
  const body = JSON.stringify(job)
  return { body, header: signature(secret, body).toString("hex") }
}

export function verifyImportJob(secret: string, body: string, header: string, now = Date.now()): Job | null {
  if (body.length > 512 || !/^[0-9a-f]{64}$/.test(header) || !timingSafeEqual(Buffer.from(header, "hex"), signature(secret, body))) return null
  try {
    const parsed: unknown = JSON.parse(body)
    return parsed && typeof parsed === "object" && validJob(parsed, now) ? parsed : null
  } catch { return null }
}

export function importWorkerUrl(deployId: string | undefined, siteName: string | undefined): URL | null {
  if (!deployId || !/^[0-9a-f]{24}$/.test(deployId) || !siteName || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(siteName) || siteName.length > 63) return null
  // A deploy permalink pins the worker to the same code and environment as the staging function.
  return new URL(`https://${deployId}--${siteName}.netlify.app/api/club/playbook-import/worker`)
}

export async function queueImport(url: URL | null, secret: string, clubId: string, id: string, revision: number, send = fetch): Promise<ImportDispatchTicket | void> {
  const auth = signImportJob(secret, { clubId, id, revision, expires: Date.now() + 60_000 })
  if (!url) return auth
  const res = await send(url, { method: "POST", body: auth.body, headers: {
    "content-type": "application/json", "x-playbook-job": auth.header,
  }, redirect: "manual", signal: AbortSignal.timeout(5_000) })
  // Netlify deploy protection evaluates the preview's own login before the function receives the request.
  // Give the signed job reference to the same-origin browser when the hosting platform requires its session.
  if (res.status === 401 || res.status === 403 || (res.status >= 300 && res.status < 400)) return auth
  if (res.status !== 202) throw new Error("Importer job scheduling failed")
}

export function importAirReady() {
  const configured = getConfig()
  return isAirPreset() && configured.provider === "openai-compatible" && configured.baseUrl === "https://openai.rc.asu.edu/v1" && isConfigured(configured)
}

function anchoredSections(sections: TextSection[]): ImportAnchor[] {
  const whole = sections.map(item => item.text).join("\n")
  const problem = importTextProblem(whole.normalize("NFKC"))
  if (problem) throw new ImportProblem(problem)
  if (whole.length > IMPORT_TEXT_CHARACTERS + 80) throw new ImportProblem("This file has too much text. Split it into smaller handoff documents.")
  if (whole.trim().length < 25) throw new ImportProblem("No readable text was found. Paste the document text or upload a text-based file.")
  const anchors: ImportAnchor[] = []
  for (const section of sections) {
    const lines = safeImportText(section.text).split(/\n\s*\n+/)
    // Join short paragraphs so the model can read a continuous thought; split long ones at a nearby space.
    let current = "", part = 0
    const save = () => {
      if (!current.trim()) return
      anchors.push({ id: `section-${anchors.length + 1}`, label: `${section.label}${part ? ` · part ${part + 1}` : ""}`, text: current.trim() })
      part++
      current = ""
    }
    for (const raw of lines) {
      let paragraph = raw.trim()
      while (paragraph.length > 1_600) {
        save()
        const space = paragraph.lastIndexOf(" ", 1_600)
        const end = space > 1_300 ? space : 1_600
        current = paragraph.slice(0, end)
        paragraph = paragraph.slice(end).trimStart()
        save()
      }
      if (!paragraph) continue
      if (current.length + paragraph.length > 1_600) save()
      current += current ? `\n\n${paragraph}` : paragraph
    }
    save()
  }
  return anchors
}

export async function extractCandidates(
  sections: TextSection[], state: DemoState, generate: typeof chatJSON = chatJSON,
): Promise<ImportCandidate[]> {
  const anchors = anchoredSections(sections)
  const proposals: ImportCandidate[] = [], duplicates = new Set<string>()
  const questions = playbookOf(state).questions.filter(question => !question.mergedInto)
  const normalize = (value: string) => value.toLowerCase().replace(/\s+/g, " ").trim()
  let group: ImportAnchor[] = [], length = 0, index = 0
  const extract = async () => {
    if (!group.length || proposals.length === IMPORT_MAX_CANDIDATES) return
    const result = await generate({
      task: "playbook_import", system: IMPORT_SYSTEM_PROMPT, temperature: 0, maxTokens: 2_600, timeoutMs: 42_000,
      user: JSON.stringify({ promptVersion: IMPORT_PROMPT_VERSION, sourceSections: group.map(section => ({ ...section, text: hideHandoffUrls(section.text) })) }),
    })
    const candidates = importCandidates(result.data, group, index)
    index += 8
    for (const candidate of candidates) {
      const key = `${candidate.category}: ${normalize(candidate.question)}: ${normalize(candidate.experience)}`
      if (duplicates.has(key)) continue
      duplicates.add(key)
      const match = questions.find(question => question.category === candidate.category && normalize(question.text) === normalize(candidate.question))
      proposals.push(match ? { ...candidate, questionId: match.id } : candidate)
      if (proposals.length === IMPORT_MAX_CANDIDATES) break
    }
    group = []; length = 0
  }
  for (const anchor of anchors) {
    if (length + anchor.text.length > 12_000) await extract()
    if (proposals.length === IMPORT_MAX_CANDIDATES) break
    group.push(anchor); length += anchor.text.length
  }
  await extract()
  return proposals
}

export async function runPlaybookImportJob(
  job: Pick<Job, "clubId" | "id" | "revision">,
  db: Pick<ImportDb, "load" | "update" | "club">,
  read: (item: StoredImport) => Promise<Original>,
  sections: (original: Original) => Promise<TextSection[]>,
  generate: typeof chatJSON = chatJSON,
): Promise<void> {
  const item = await db.load(job.clubId, job.id)
  if (!item?.archive_ready || item.status !== "staged" || item.input_revision !== job.revision || item.attempts >= IMPORT_MAX_ATTEMPTS) return
  const active = await db.update(item, { status: "processing", attempts: item.attempts + 1, error: null })
  if (!active) return
  try {
    const club = await db.club.loadClub(active.club_id)
    if (!club) return
    const document = await read(active)
    const candidates = await extractCandidates(await sections(document), club.state, generate)
    await db.update(active, { status: "review", candidates })
  } catch (error) {
    const message = error instanceof ImportProblem ? error.message : "Extraction did not finish. Retry the import or submit a fresh copy."
    await db.update(active, { status: "failed", error: message })
  }
}
