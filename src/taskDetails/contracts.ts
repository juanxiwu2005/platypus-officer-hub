export interface TaskExternalLink { label: string; url: string }
export interface TaskAttachment { id: string; name: string; size: number; dataUrl?: string; blobKey?: string; storage?: "club" }
export type SharedTaskAttachment = TaskAttachment & { storage: "club" }
export const TASK_FILE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export const TASK_FILES_ENV = "PLATYPUS_TASK_FILES"
export const TASK_FILE_READS_ENV = "PLATYPUS_TASK_FILE_READS"
export interface TaskWorkRecord { authorId: string; details: string; attachmentIds: string[]; savedOn: string }
export interface TaskSubmission extends TaskWorkRecord { id: string; ownerVersion: number }
export interface TaskWork {
  version: 1 | 2
  revision: number
  files: TaskAttachment[]
  drafts: TaskWorkRecord[]
  submissions: TaskSubmission[]
}
export type TaskAuthorization = { kind: "access" | "legacy"; token: string }
export interface TaskWorkInput {
  details: string
  attachments: TaskAttachment[]
  expectedRevision: number
  expectedOwnerId: string | null
  expectedOwnerVersion: number
  submit: boolean
}

/** Shared history is read on demand. File bytes are fetched separately. */
export interface SubmissionHistoryItem extends TaskSubmission {
  files: Omit<TaskAttachment, "dataUrl">[]
}
export interface SubmissionHistoryPage {
  ok: true
  entries: SubmissionHistoryItem[]
  next: string | null
}
export interface SubmissionHistoryFile {
  ok: true
  file: TaskAttachment
}
export interface SubmissionHistoryQuery {
  nodeId: string
  revision: number
  scope: string
  after?: string
}
export interface SubmissionHistoryClient {
  page(query: SubmissionHistoryQuery, signal?: AbortSignal): Promise<SubmissionHistoryPage>
  file(query: SubmissionHistoryQuery, submissionId: string, fileId: string, signal?: AbortSignal): Promise<SubmissionHistoryFile>
}
