import type { PlaybookCategory } from "../../data/types"

/**
 * The wire format of /api/club/playbook-community (src/server/community/handler.ts). See src/data/community.ts for the product
 * rules and supabase/migrations/20261212000000_playbook_community.sql for the table.
 */

export type CommunityStatus = "pending" | "approved" | "declined"

/** An approved entry as every signed-in club reads it. The submitting club is not named. */
export interface CommunityEntry {
  id: string
  category: PlaybookCategory
  question: string
  answer: string
  /** The preset question the President reused, if any; the answer then shows under that question. */
  communityId?: string
  approvedOn: string
}

/** One of the club's own submissions, so its Playbook can show the review status. */
export interface CommunitySubmission { answerId: string; status: CommunityStatus }

/** A submission waiting for review, as a community admin sees it. */
export interface CommunityReviewItem {
  id: string
  clubName: string
  category: PlaybookCategory
  question: string
  answer: string
  communityId?: string
  submittedOn: string
}

export interface CommunityOverview {
  ok: true
  entries: CommunityEntry[]
  mine: CommunitySubmission[]
  admin: boolean
  /** Present only for a community admin. */
  review?: CommunityReviewItem[]
}

export interface CommunitySubmitRequest { op: "submit"; clubId: string; answerId: string }
export interface CommunityReviewRequest { op: "review"; clubId: string; id: string; decision: "approve" | "decline" }
export interface CommunityFailure { ok: false; reason: string; message: string }

/** At most this many submissions per club wait for review at once, and at most this many per club per day. */
export const COMMUNITY_PENDING_LIMIT = 20
export const COMMUNITY_DAILY_LIMIT = 10
/** The newest approved entries every club reads. */
export const COMMUNITY_READ_LIMIT = 500
