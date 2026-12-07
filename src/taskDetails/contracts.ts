export interface TaskExternalLink { label: string; url: string }
export interface TaskAttachment { id: string; name: string; size: number; dataUrl?: string; blobKey?: string; storage?: "club" }
export type SharedTaskAttachment = TaskAttachment & { storage: "club" }
export const TASK_FILE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export const TASK_FILES_ENV = "PLATYPUS_TASK_FILES"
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
