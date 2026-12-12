import type { CommunityRequest } from "./playbookCommunity"

/** The browser's call to /api/club/handover-invite (src/server/handoverInvite.ts). */
export interface HandoverInviteClient {
  /** The server has email set up for this club and this is the member's own view (not a test view as someone else). */
  readonly available: boolean
  /** Asks Platypus to email the named next officer of `roleId` their join link. Throws with the server's message when it can't. */
  send(roleId: string): Promise<{ sentTo: string }>
}

interface InviteSync { readonly clubId: string | null; readonly actingAs: string | null; readonly canSendHandoverInvite: boolean; refresh(): Promise<void> }

export function handoverInviteClient(call: CommunityRequest, sync: InviteSync): HandoverInviteClient {
  return {
    get available() { return sync.canSendHandoverInvite },
    async send(roleId) {
      const clubId = sync.actingAs ? null : sync.clubId
      if (!clubId) throw new Error("Switch back to your own view to send the invitation.")
      const result = await call<{ sentTo: string }>("handover-invite", { clubId, roleId })
      await sync.refresh().catch(() => undefined)
      return { sentTo: result.sentTo }
    },
  }
}
