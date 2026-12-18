import { createContext, useContext, type ReactNode } from "react"
import type { SubmissionHistoryClient } from "../taskDetails/contracts"
import type { PlaybookImportClient } from "./client/playbookImport"
import type { PlaybookCommunityClient } from "./client/playbookCommunity"
import type { SharedTaskAttachment, TaskAttachment } from "../taskDetails/contracts"

export type TestViewResult = { ok: true } | { ok: false; message: string }

export interface SharedTaskFiles {
  readonly canUseTaskFiles: boolean
  readonly canUploadTaskFiles: boolean
  uploadTaskFile(nodeId: string, ownerVersion: number, file: TaskAttachment, bytes: Blob): Promise<SharedTaskAttachment>
  downloadTaskFile(nodeId: string, attachmentId: string): Promise<Blob>
}

/**
 * What the top bar's Test tools need from server mode (DECISIONS.md §10): whether the server allows member switching and the test
 * tools for this account in this club, the account's own seat, and member switching itself. src/server/client/sync.ts (ClubSync)
 * provides it; the reset, start fresh and move clock tools go through the store's `testTool`.
 */
export interface TestBridge {
  readonly testViewAs: boolean
  readonly testTools: boolean
  readonly ownPersonId: string | null
  readonly actingAs: string | null
  actAs(personId: string | null): Promise<TestViewResult>
}

/**
 * Present only when the app runs on the server (server migration step 1, docs/server-migration/PLAN.md). Kept tiny because the entry
 * bundle loads it: everything else of server mode is in the src/server/client chunk. `menu` sits in the top bar after the Test pill.
 */
export interface ServerSession {
  email: string | null
  menu: ReactNode
  test?: TestBridge
  /** Server-confirmed identity for local Ask history. It disappears when this account or seat loses access. */
  chatScope?: () => { accountId: string; clubId: string; personId: string } | null
  playbookImport?: PlaybookImportClient
  /** The shared ASU community library (src/server/community/handler.ts). */
  playbookCommunity?: PlaybookCommunityClient
  taskFiles?: SharedTaskFiles
  assignmentMail?: { readonly canQueueAssignmentEmail: boolean }
  /** Whether this deployment's reminder worker emails this club (ClubSync, from the server's snapshot). */
  reminderMail?: { readonly automaticReminderEmail: boolean }
  handoverMail?: {
    readonly canSendHandoverInvite: boolean
    sendHandoverInvite(roleId: string, personId: string): Promise<"accepted" | "retry" | "not_allowed">
  }
  submissionHistory?: SubmissionHistoryClient
  clubBackup?: { prepareClubBackup(): Promise<object> }
}

export const ServerSessionContext = createContext<ServerSession | null>(null)
export const useServerSession = (): ServerSession | null => useContext(ServerSessionContext)

let publicDemo = false
/** The public demo (/demo/) is the browser demo in every build: it marks itself before the app loads (src/demo/main.tsx). */
export function markPublicDemo() { publicDemo = true }
/** True on the public demo page (demo/index.html), which keeps its club in browser memory and sends only AI questions. */
export const publicDemoBuild = (): boolean => publicDemo
/** Whether this build runs on the server: VITE_PLATYPUS_SERVER=on, set per Netlify deploy context, except in the public demo. */
export const serverBuild = (): boolean => !publicDemo && (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_PLATYPUS_SERVER === "on"

/**
 * Whether choosing "Platypus sends automatically" really sends email here. The demo build keeps its simulated automatic mode;
 * the signed-in build only when the server says this deployment's reminder worker emails this club (F-01).
 */
export function useAutomaticReminderEmail(): boolean {
  const session = useServerSession()
  return !serverBuild() || session?.reminderMail?.automaticReminderEmail === true
}
