/**
 * The two walkthrough flows, in order. A step's `path` is its route under /welcome; `optional` steps can be skipped.
 * `section` groups founder steps under the three labels of the progress chain (Club, Team, Invite); a step without one shows no chain.
 */
export type FlowSection = "club" | "team" | "invite"
export interface FlowStep { id: string; path: string; label: string; optional: boolean; section?: FlowSection }
export type FlowName = "founder" | "member"

// ob-7 (Juanxi, 2026-12-02, design A with "click the organization chart"): one question per screen. Club: name, then one-sentence mission.
// Team: how to start (standard officers, constitution or just me), the work groups, then who does what on the organization chart; Continue on
// that screen creates the club. Invite: one message to copy. Ready closes setup. The first event and how reminders go out moved to phase 2
// (the guided tour, not built yet); new clubs start with reminders sent automatically. Old addresses redirect.
// Settings redesign (DECISIONS.md §9b, §11.4, 2026-12-05): busy weeks no longer shape scheduling, so the member preview no longer asks
// for them; its Busy weeks screen is gone and its old address opens Done. Stored busy weeks are kept.
// Availability (Juanxi, 2026-12-12): Team > Meeting time > My availability is a required step for everyone. The president marks it right
// after Who does what creates the club (so their person exists, also on the server); an officer marks it after Reminders. Done and Ready
// send anyone without a usual free half hour back to it.
// Reminders (Juanxi, 2026-12-12): after Availability the president chooses how many reminder emails each task gets, their own reminder
// time and the reminder-email consent (required). Ready sends a president without that consent back to it.
export const FOUNDER_STEPS: FlowStep[] = [
  { id: "founder.name", path: "founder/name", label: "Club name", optional: false, section: "club" },
  { id: "founder.mission", path: "founder/mission", label: "Mission", optional: false, section: "club" },
  { id: "founder.start", path: "founder/start", label: "How to start", optional: false, section: "team" },
  { id: "founder.groups", path: "founder/groups", label: "Teams", optional: false, section: "team" },
  { id: "founder.team", path: "founder/team", label: "Who does what", optional: false, section: "team" },
  { id: "founder.availability", path: "founder/availability", label: "Availability", optional: false, section: "team" },
  { id: "founder.reminders", path: "founder/reminders", label: "Reminders", optional: false, section: "team" },
  { id: "founder.invite", path: "founder/invite", label: "Invite", optional: false, section: "invite" },
  { id: "founder.ready", path: "founder/ready", label: "Ready", optional: false },
]
export const MEMBER_STEPS: FlowStep[] = [
  { id: "member.invitation", path: "member/invitation", label: "Invitation", optional: false },
  { id: "member.reminders", path: "member/reminders", label: "Reminders", optional: false },
  { id: "member.availability", path: "member/availability", label: "Availability", optional: false },
  { id: "member.done", path: "member/done", label: "Done", optional: false },
]
export const FLOWS: Record<FlowName, FlowStep[]> = { founder: FOUNDER_STEPS, member: MEMBER_STEPS }

/** Which flow and step a /welcome sub-path belongs to, or null (welcome page, entry bridges or an old address that redirects). */
export function stepAt(pathname: string): { flow: FlowName; index: number } | null {
  const sub = pathname.replace(/^\/welcome\/?/, "")
  for (const flow of ["founder", "member"] as const) {
    const index = FLOWS[flow].findIndex(s => s.path === sub)
    if (index >= 0) return { flow, index }
  }
  return null
}
