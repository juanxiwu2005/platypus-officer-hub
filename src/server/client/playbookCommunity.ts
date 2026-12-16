import type { CommunityOverview } from "../community/contract"
export type { CommunityEntry, CommunityOverview, CommunityReviewItem, CommunityStatus, CommunitySubmission } from "../community/contract"

/** The browser's calls to /api/club/playbook-community (src/server/community/handler.ts). */
export interface PlaybookCommunityClient {
  overview(): Promise<CommunityOverview>
  submit(answerId: string): Promise<void>
  review(id: string, decision: "approve" | "decline"): Promise<void>
}

export type CommunityRequest = <T>(path: string, body?: unknown) => Promise<T>

export function playbookCommunityClient(call: CommunityRequest, getClubId: () => string | null): PlaybookCommunityClient {
  const club = () => {
    const id = getClubId()
    if (!id) throw new Error("Join a club before using the community library.")
    return id
  }
  return {
    overview: () => call<CommunityOverview>(`playbook-community?${new URLSearchParams({ club: club() })}`),
    async submit(answerId) { await call("playbook-community", { op: "submit", clubId: club(), answerId }) },
    async review(id, decision) { await call("playbook-community", { op: "review", clubId: club(), id, decision }) },
  }
}
