import type { PlaybookCategory } from "../../data/types"

export const IMPORT_FILE_BYTES = 3_000_000
export const IMPORT_TEXT_CHARACTERS = 60_000
export const IMPORT_MAX_CANDIDATES = 30

export interface ImportAnchor { id: string; label: string; text: string }
export interface ImportCandidate {
  id: string
  question: string
  category: PlaybookCategory
  experience: string
  questionId?: string
  appliesWhen?: string
  observedResult?: string
  sourceAnchors: ImportAnchor[]
  sourceLinks?: string[]
  reviewFlags: string[]
}
export type ImportStatus = "staged" | "processing" | "review" | "published" | "withdrawn" | "failed"
export interface ImportSummary {
  id: string
  name: string
  status: ImportStatus
  createdOn: string
  archiveReady: boolean
  retryable: boolean
  publishedCount?: number
  error?: string
}
export interface ImportBatch extends ImportSummary { candidates: ImportCandidate[]; canResubmit: boolean }
export interface ImportSelection { id: string; question: string; category: string; experience: string; questionId?: string; sourceLinks?: string[] }

export type ImportSource =
  | { kind: "text"; name: string; text: string }
  | { kind: "file"; file: File }
  | { kind: "drive"; url: string; accessToken: string }
export type ImportWireSource = Exclude<ImportSource, { kind: "file" }>
  | { kind: "file"; name: string; mime: string; contentBase64: string }

export interface ImportListResult { ok: true; imports: ImportSummary[]; canPublish: boolean }
export interface ImportDispatchTicket { body: string; header: string }
export interface ImportBatchResult { ok: true; batch: ImportBatch; canPublish: boolean; dispatch?: ImportDispatchTicket }
export interface ImportOriginalResult { ok: true; url: string }
export interface ImportFailure { ok: false; reason: string; message: string; conflicts?: string[] }
