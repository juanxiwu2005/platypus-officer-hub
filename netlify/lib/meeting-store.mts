import type { FeedMeeting } from "../../src/lib/calendarFeed.ts"

/**
 * Calendar option B: where the subscription feed reads meetings from. This is the connection only (Juanxi, 2026-12-02):
 * once the site runs on a server with a database, a real store implements this interface and is passed to
 * setMeetingStore(); /api/calendar-feed then works with no other change.
 *
 * What a real store must do:
 * - Give each officer one secret feed token (see newFeedToken()); keep only its SHA-256 hash, never the token itself.
 * - Look a token up by its hash and return the officer's club meetings, or null when the token is unknown or revoked.
 * - Let the officer make a new token (the old link stops working), because anyone with the link can read the feed.
 */
export interface MeetingStore {
  /** The feed behind a token hash: the calendar's name and its meetings, or null for an unknown or revoked token. */
  feedFor(tokenHash: string): Promise<{ name: string; meetings: FeedMeeting[] } | null>
}

let store: MeetingStore | null = null

/** Plug in the server's store. Called once at start-up by the hosting setup; tests pass a fake. */
export function setMeetingStore(next: MeetingStore | null) { store = next }
export const meetingStore = (): MeetingStore | null => store

/** A new secret feed token: 32 random bytes, URL-safe. Shown to the officer once, inside their feed link. */
export function newFeedToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

/** How a token is stored and looked up: its SHA-256, hex. */
export async function hashFeedToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, "0")).join("")
}

/** A token as newFeedToken() makes it: 43 URL-safe characters. Anything else is refused before any lookup. */
export const isFeedToken = (token: string) => /^[A-Za-z0-9_-]{43}$/.test(token)
