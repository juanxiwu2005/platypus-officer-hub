import type { TaskAttachment, TaskSubmission, TaskWork, TaskWorkRecord } from "./contracts"

export const PERSONAL_TASK_EXPORT_PAGE_SIZE = 24

export type PersonalTaskExportFile = Omit<TaskAttachment, "dataUrl"> & { inline?: true }

type EntryMetadata = {
  nodeId: string
  title: string
  workVersion: TaskWork["version"]
  workRevision: number
  cursor: string
  files: PersonalTaskExportFile[]
}

export type PersonalTaskExportEntry = EntryMetadata & (
  | { kind: "submission"; record: TaskSubmission }
  | { kind: "draft"; record: TaskWorkRecord }
)

export interface PersonalTaskExportQuery { scope: string; revision: number }

export interface PersonalTaskExportPage {
  ok: true
  entries: PersonalTaskExportEntry[]
  next: string | null
}

export interface PersonalTaskExportClient {
  page(after?: string): Promise<PersonalTaskExportPage>
  file(nodeId: string, fileId: string): Promise<TaskAttachment>
  cloud?(nodeId: string, fileId: string): Promise<Blob>
  verify(): Promise<void>
}

export class PersonalTaskExportChanged extends Error {}
