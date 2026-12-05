import type { DemoState } from "./types"

/**
 * Whether a person holds their officer seat (Settings redesign §11.5, Juanxi 2026-12-05). Only someone who holds their seat can
 * be an accepted assignee: a task given to a seat nobody holds yet waits in Not claimed, named to them, until they accept it.
 *
 * - The person acting (the viewer, who creates the event) holds their seat.
 * - In a club someone set up (`org.setupCompletedOn`, the founder's setup in this browser or on the server), an officer the
 *   president named holds the seat once they have finished their own welcome (`Person.setupCompletedOn`), as the officer
 *   preview's Joined and Invited say (onboarding/founder/invite/links.ts). The founder is marked when the club is created.
 * - The fictional sample club, which nobody set up, treats every sample officer as present, as it always has.
 */
export function holdsSeat(s: DemoState, personId: string): boolean {
  if (personId === s.viewerId || !s.org.setupCompletedOn) return true
  return !!s.people.find(p => p.id === personId)?.setupCompletedOn
}
