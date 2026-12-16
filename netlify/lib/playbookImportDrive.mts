import { IMPORT_FILE_BYTES } from "../../src/server/playbookImport/contract.ts"
import { importFile, ImportProblem, importText, type Original } from "../../src/server/playbookImport/handler.ts"
import { boundedBody } from "./playbookImportStorage.mts"

const DOC_TYPE = "application/vnd.google-apps.document"
const FILE_EXTENSIONS = new Map([
  ["application/pdf", "pdf"], ["application/msword", "doc"],
  ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "docx"],
])
const DRIVE_FILES = "https://www.googleapis.com/drive/v3/files/"
export function driveFileId(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2_048) return null
  let url: URL
  try { url = new URL(value) } catch { return null }
  if (url.protocol !== "https:" || url.port || url.username || url.password) return null
  let id: string | null | undefined
  if (url.hostname === "docs.google.com") id = url.pathname.match(/^\/document\/(?:u\/\d+\/)?d\/([^/]+)(?:\/|$)/)?.[1]
  if (url.hostname === "drive.google.com") id = url.pathname.match(/^\/file\/d\/([^/]+)(?:\/|$)/)?.[1] ?? (url.pathname === "/open" ? url.searchParams.get("id") : null)
  return id && /^[\w-]{10,200}$/.test(id) ? id : null
}

export async function readDriveOriginal(value: unknown, token: unknown, request = fetch): Promise<Original> {
  const id = driveFileId(value)
  if (!id || typeof token !== "string" || !/^[\w.-]{10,4096}$/.test(token)) {
    throw new ImportProblem("Choose the matching file in Google Drive and authorize access.")
  }
  const init = { headers: { authorization: `Bearer ${token}` }, redirect: "error" as const, signal: AbortSignal.timeout(12_000) }
  const href = `${DRIVE_FILES}${id}`
  try {
    const lookup = await request(`${href}?fields=id,name,mimeType,size,capabilities(canDownload)&supportsAllDrives=true`, init)
    if (!lookup.ok) throw new ImportProblem("Google Drive could not open the selected file. Confirm access or upload a copy.")
    const file = JSON.parse(new TextDecoder().decode(await boundedBody(lookup, 16_000))) as {
      id?: string; name?: string; mimeType?: string; size?: string; capabilities?: { canDownload?: boolean }
    }
    if (file.id !== id || !file.mimeType || file.capabilities?.canDownload !== true
      || (file.mimeType !== DOC_TYPE && !FILE_EXTENSIONS.has(file.mimeType))) {
      throw new ImportProblem("Choose a downloadable Google Doc, PDF, or Word document.")
    }
    if (Number(file.size) > IMPORT_FILE_BYTES && file.mimeType !== DOC_TYPE) throw new RangeError()
    const response = await request(file.mimeType === DOC_TYPE ? `${href}/export?mimeType=text%2Fplain` : `${href}?alt=media&supportsAllDrives=true`, init)
    if (!response.ok) throw new ImportProblem("Google Drive could not export the selected document. Upload a copy or paste its text.")
    const bytes = await boundedBody(response, IMPORT_FILE_BYTES)
    if (file.mimeType === DOC_TYPE) {
      return importText(file.name ? `${file.name}.txt` : "Google Docs handoff.txt", new TextDecoder("utf-8", { fatal: true }).decode(bytes))
    }
    const extension = FILE_EXTENSIONS.get(file.mimeType)!
    const name = file.name || "Drive handoff"
    return importFile(name.toLowerCase().endsWith(`.${extension}`) ? name : `${name}.${extension}`, bytes)
  } catch (error) {
    if (error instanceof ImportProblem) throw error
    if (error instanceof RangeError) throw new ImportProblem("Choose a Drive file of up to 3 MB.")
    throw new ImportProblem("The selected Google Drive file could not be downloaded. Select it again or upload a copy.")
  }
}
