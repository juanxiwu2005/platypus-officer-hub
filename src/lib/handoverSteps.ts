import type { DemoState, HandoverMeeting, RoleHandoff } from "../data/types"
import { progressOf, REQUIRED_CARD, REQUIRED_CARD_COUNT } from "../data/learning/progress"
import { handoverReadingIds } from "../data/learning/readings"

/**
 * The five-step handover (Juanxi 2026-11-29; docs/feedback-fix/HANDOFF_FIVE_STEP_CONTRACT.md). One role, five steps in a fixed
 * order: the president names the next officer; the next officer reads the club's documents (the six school documents unless the
 * club changed the list in Settings, 2026-11-30), then flips the 75 required rule cards; the president and the next officer each
 * confirm their one-on-one; the president confirms the handover. A step opens only when every earlier step is done, and the
 * reducer checks the same rules (handoverBlockers), so the numbers on the screen are the real order. Whoever may manage the role's
 * handover (mayManageHandover) acts as its lead; for the President role that is the president alone (Juanxi, 2026-12-12).
 *
 * Pure functions over DemoState: no store, no React, and no learning content (only ids from progress.ts and readings.ts), so the
 * role cards can use them without loading the card deck. Frozen in Stage A: change the signatures only through the contract.
 */
/** The ids on the club's handover reading list, in order (step 2 counts these; the titles and links load with the pages). */
export { handoverReadingIds }
export const HANDOVER_STEP_IDS = ["name", "read", "cards", "meet", "handover"] as const
export type HandoverStepId = typeof HANDOVER_STEP_IDS[number]
export const HANDOVER_STEP_TITLES: Record<HandoverStepId, string> = {
  name: "Name the next officer",
  read: "Read the documents",
  cards: "Flip the rule cards",
  meet: "One-on-one with the president",
  handover: "Confirm the handover",
}
/** Who does a step: the handover lead (whoever may manage the role's handover), the next officer, or both. */
export type HandoverActor = "lead" | "incoming" | "both"
export interface HandoverStep {
  id: HandoverStepId
  title: string
  actor: HandoverActor
  /** The people who act on this step, when known (lead first). */
  actorIds: string[]
  done: boolean
  /** An earlier step is not done yet, so this one cannot start (never true for a done step). */
  locked: boolean
  /** The viewer can act on this step now. */
  mine: boolean
  /** A short "what is left", e.g. "2 of 6 read", "31 of 75 cards". */
  detail: string
}

const presidentId = (s: DemoState) => s.roles.find(r => r.fn === "president")?.holderId ?? null
const recordOf = (s: DemoState, roleId: string): RoleHandoff | undefined => s.handoffRoles.find(r => r.roleId === roleId)

/**
 * The person who acts as "the president" for this role's handover (the one-on-one, and the name the pages show): the president,
 * for every role. Juanxi, 2026-12-12: nobody but the president manages the President role's handover, so the vice president no
 * longer stands in for it (this replaces amendment §1.7a), in the demo and on the server alike.
 */
export function handoverLeadId(s: DemoState, _roleId: string): string | null {
  return presidentId(s)
}

/** The role the viewer holds now as a current officer (their own seat, held by them), or undefined. */
const viewerRole = (s: DemoState) => {
  const me = s.viewerId
  const viewer = me ? s.people.find(person => person.id === me && !person.leftOn && !person.incomingFor) : undefined
  return viewer ? s.roles.find(role => role.id === viewer.roleId && role.holderId === me) : undefined
}

/** Whether `roleId` reports to `topId` through the reporting lines, at any depth; a loop in the data ends the walk. */
const reportsUnder = (s: DemoState, roleId: string, topId: string): boolean => {
  const visited = new Set([roleId])
  let parent = s.roles.find(role => role.id === roleId)?.reportsToId
  while (parent && !visited.has(parent)) {
    if (parent === topId) return true
    visited.add(parent)
    parent = s.roles.find(role => role.id === parent)?.reportsToId
  }
  return false
}

/**
 * Who may manage a role's handover (Juanxi, 2026-12-12), in the demo and on the server, and in the reducer, the pages and the
 * invitation endpoint alike:
 * - the president manages every handover, their own included;
 * - nobody but the president manages the President role's handover;
 * - anyone else manages their own role's handover and those of the roles under it: roles that report to theirs at any depth, and
 *   the roles on a team they lead (`org.workflowTeams[].leadRoleId`, membership from `org.workflowRoleTeams`) with the roles under
 *   those. Being on the same team without leading it gives no say over a teammate's handover.
 */
export function mayManageHandover(s: DemoState, roleId: string): boolean {
  const own = viewerRole(s)
  const target = s.roles.find(role => role.id === roleId)
  if (!own || !target) return false
  if (own.fn === "president") return true
  if (target.fn === "president") return false
  if (own.id === target.id || reportsUnder(s, target.id, own.id)) return true
  const led = new Set((s.org.workflowTeams ?? []).filter(team => team.leadRoleId === own.id).map(team => team.id))
  if (!led.size) return false
  const teamOf = s.org.workflowRoleTeams ?? {}
  const onLedTeam = (id: string) => led.has(teamOf[id] ?? "")
  return onLedTeam(target.id) || s.roles.some(role => role.id !== own.id && onLedTeam(role.id) && reportsUnder(s, target.id, role.id))
}

/**
 * Whether the viewer may name this person (a person id, or null for a new person) as the role's next officer: whoever may manage
 * the role's handover (mayManageHandover), never naming themself. The reducer and the name step's list use the same rule.
 */
export function mayNameSuccessor(s: DemoState, roleId: string, personId: string | null): boolean {
  const me = s.viewerId
  if (!me || personId === me) return false
  return mayManageHandover(s, roleId)
}

/**
 * Whether the new next officer named for this role has joined (Juanxi, 2026-12-12: Undo goes away once they have). In the demo,
 * joining is finishing the member welcome in this browser (`setupCompletedOn`). On the server it is their account taking the seat:
 * the join stores their confirmed account address and a setup marker on the person (syncVerifiedAccountEmail), which the server's
 * reducer sees directly; the member view hides those and gives a manager only `incomingJoined` on the handover record. An existing
 * officer named for another role is never "new".
 */
export function successorJoined(s: DemoState, roleId: string): boolean {
  const r = recordOf(s, roleId)
  const person = r?.incomingId ? s.people.find(p => p.id === r.incomingId) : undefined
  if (!r || r.completed || !person || person.incomingFor !== roleId) return false
  return !!r.incomingJoined || !!person.setupCompletedOn || !!person.accountEmail || !!person.accountSetup
}

/**
 * The next officer's reading and required-card counts (their own saved progress, shared with Rules → Study). Readings count
 * against the club's current list (Settings → Onboarding, 2026-11-30; default the six school documents): a read id that left the
 * list does not count, and a reading added later is one more to read.
 */
export function handoverLearning(s: DemoState, personId: string | null) {
  const summary = personId && !s.learning?.[personId] ? s.handoverLearningSummary?.[personId] : undefined
  if (summary) return summary
  const p = personId ? progressOf(s, personId) : { read: [], known: [] }
  const list = handoverReadingIds(s)
  return { read: list.filter(id => p.read.includes(id)).length, readings: list.length, cards: p.known.filter(id => REQUIRED_CARD.test(id)).length, required: REQUIRED_CARD_COUNT }
}

export const meetingDone = (m: HandoverMeeting | undefined | null) => !!m?.presidentOn && !!m?.incomingOn

/**
 * Why "Confirm the handover" cannot be pressed yet, in plain words, in step order; empty when it can. The reducer refuses the
 * handover while this is not empty (W1), and the page shows the same lines under the disabled button.
 */
export function handoverBlockers(s: DemoState, roleId: string): string[] {
  const r = recordOf(s, roleId)
  if (r?.completed) return []
  if (!r?.incomingId) return ["Name the next officer first."]
  const candidate = s.people.find(p => p.id === r.incomingId)
  const first = candidate?.name.split(" ")[0] ?? "The next officer"
  const l = handoverLearning(s, r.incomingId)
  const out: string[] = []
  if (s.memberSnapshot && candidate?.incomingFor && !candidate.setupCompletedOn) out.push(`${first} has not finished officer setup yet.`)
  if (l.read < l.readings) out.push(`${first} has read ${l.read} of ${l.readings} documents.`)
  if (l.cards < l.required) out.push(`${first} has ${l.cards} of ${l.required} rule cards.`)
  if (!r.meeting?.presidentOn) out.push("The one-on-one is not marked as done yet.")
  else if (!r.meeting.incomingOn) out.push(`${first} has not confirmed the one-on-one yet.`)
  return out
}

/** The five steps of one role's handover, for the viewer (s.viewerId). */
export function handoverSteps(s: DemoState, roleId: string): HandoverStep[] {
  const r = recordOf(s, roleId)
  const me = s.viewerId
  const leadId = handoverLeadId(s, roleId)
  const incomingId = r?.incomingId ?? null
  const completed = !!r?.completed
  const l = handoverLearning(s, incomingId)
  const m = r?.meeting
  const done: Record<HandoverStepId, boolean> = {
    name: completed || !!incomingId,
    read: completed || (!!incomingId && l.read >= l.readings),
    cards: completed || (!!incomingId && l.cards >= l.required),
    meet: completed || meetingDone(m),
    handover: completed,
  }
  // Step 1 is open to whoever manages the role's handover; steps 4 and 5 stay with the president (DECISIONS §16, 2026-12-12).
  const isLead = !!me && leadId === me
  const isIncoming = !!incomingId && incomingId === me
  const mineFor: Record<HandoverStepId, boolean> = {
    name: mayManageHandover(s, roleId),
    read: isIncoming,
    cards: isIncoming,
    meet: (isLead && !m?.presidentOn) || (isIncoming && !!m?.presidentOn && !m?.incomingOn),
    handover: isLead,
  }
  const detail: Record<HandoverStepId, string> = {
    name: incomingId ? s.people.find(p => p.id === incomingId)?.name ?? "Named" : completed ? "left open" : "name the next officer",
    read: `${l.read} of ${l.readings} read`,
    cards: `${l.cards} of ${l.required} cards`,
    meet: meetingDone(m) ? "done" : m?.presidentOn ? "waiting for the next officer's confirmation" : m?.on ? `planned for ${m.on}` : "not yet",
    handover: completed ? (incomingId ? "handed over" : "left open") : "not yet",
  }
  const actor: Record<HandoverStepId, HandoverActor> = { name: "lead", read: "incoming", cards: "incoming", meet: "both", handover: "lead" }
  const ids = (a: HandoverActor) => (a === "lead" ? [leadId] : a === "incoming" ? [incomingId] : [leadId, incomingId]).filter((id): id is string => !!id)
  return HANDOVER_STEP_IDS.map((id, i) => {
    const locked = !done[id] && HANDOVER_STEP_IDS.slice(0, i).some(prev => !done[prev])
    const step: HandoverStep = { id, title: HANDOVER_STEP_TITLES[id], actor: actor[id], actorIds: ids(actor[id]), done: done[id], locked, mine: mineFor[id] && !done[id] && !locked, detail: detail[id] }
    return step
  })
}

/** The step a page opens on: the first not done; after the handover, the last one (never back to an earlier step). */
export const currentHandoverStep = (steps: HandoverStep[]) => {
  const i = steps.findIndex(x => !x.done)
  return i < 0 ? steps.length - 1 : i
}

/** Done steps, 0–5, for the role row's five-part bar. */
export const handoverDoneCount = (steps: HandoverStep[]) => steps.filter(x => x.done).length

/**
 * One line for a role row: the viewer's own open step first ("You: …"), otherwise who acts on the first open step and what is left.
 * After the handover: "Handed over", or "Left open" when nobody took the role.
 */
export function handoverLine(s: DemoState, steps: HandoverStep[]): { text: string; mine: boolean; done: boolean } {
  const last = steps[steps.length - 1]
  if (last.done) return { text: last.detail === "left open" ? "Left open" : "Handed over", mine: false, done: true }
  const mine = steps.find(x => x.mine)
  if (mine) return { text: `You: ${mine.id === "name" ? "name the next officer" : mine.id === "meet" ? "one-on-one" : mine.id === "handover" ? "confirm the handover" : mine.detail}`, mine: true, done: false }
  const next = steps.find(x => !x.done)!
  // The one-on-one waits on the president until they mark it done, then on the next officer's confirmation.
  const waitingOnIncoming = next.id === "meet" && next.detail.startsWith("waiting")
  const whoId = waitingOnIncoming ? next.actorIds[next.actorIds.length - 1] : next.actorIds[0]
  const name = whoId ? s.people.find(p => p.id === whoId)?.name.split(" ")[0] : undefined
  if (!name) return { text: next.actor === "incoming" ? "Waiting for the next officer" : next.detail, mine: false, done: false }
  return { text: `${name}: ${next.id === "name" ? "name the next officer" : next.id === "meet" ? "one-on-one" : next.id === "handover" ? "confirm the handover" : next.detail}`, mine: false, done: false }
}

/**
 * Which roles a person sees: the president and vice president see every role; anyone else only the roles they hand over or take
 * over (Juanxi 2026-11-28). Counts on Playbook's entry use the same list.
 */
export function visibleHandoverRoleIds(s: DemoState): string[] {
  const me = s.viewerId
  // The same rule as capabilities.ts `isLead`, written out: this file is in the closed handover-rules chunk (learningBundle.test.ts),
  // so it cannot import the data modules.
  if (!me) return []
  const lead = !s.memberSnapshot && s.roles.some(r => r.holderId === me && (r.fn === "president" || r.fn === "vice_president"))
  if (lead) return s.roles.map(r => r.id)
  return s.roles.filter(role => {
    const r = recordOf(s, role.id)
    return mayManageHandover(s, role.id) || role.holderId === me || r?.outgoingId === me || r?.incomingId === me
  }).map(r => r.id)
}

/** The role the viewer is taking over and has not finished, if any (their "My handover" page and home card). */
export function myIncomingRoleId(s: DemoState): string | null {
  return s.handoffRoles.find(h => !h.completed && !!h.incomingId && h.incomingId === s.viewerId)?.roleId ?? null
}

/** One open handover step that is the viewer's to do now (myHandoverActions). */
export interface MyHandoverAction { roleId: string; step: HandoverStepId; lead: boolean }

/**
 * The viewer's own open handover steps, one per role, in role order (Playbook × Handoff, option C + E, Juanxi 2026-11-30;
 * docs/feedback-fix/HANDOFF_PLACEMENT_CONTRACT.md): a step is listed when it is `mine` (the viewer may act on it now). `lead` is
 * true when the viewer acts as the role's handover lead (steps 1, 4 and 5), false for the next officer's own steps. The Playbook
 * navigation badge counts these; the Reminders home card lists the lead ones. Only roles the viewer may see, and only roles whose
 * handover has started (an open record in `handoffRoles`), count.
 */
export function myHandoverActions(s: DemoState): MyHandoverAction[] {
  const me = s.viewerId
  if (!me) return []
  const out: MyHandoverAction[] = []
  for (const roleId of visibleHandoverRoleIds(s)) {
    // Only during a handover (amendment, 2026-11-30): a role counts once its handover has started (it has an open record), so
    // outside a handover season the home card and the badge stay away; the board is where a handover starts.
    const r = s.handoffRoles.find(h => h.roleId === roleId)
    if (!r || r.completed) continue
    const step = handoverSteps(s, roleId).find(x => x.mine)
    // Naming is open to whoever manages the role (2026-12-12), but only the president is counted on for it: for anyone else it
    // is a choice, so it adds no badge or home card.
    if (step && !(step.id === "name" && handoverLeadId(s, roleId) !== me)) out.push({ roleId, step: step.id, lead: handoverLeadId(s, roleId) === me && step.id !== "read" && step.id !== "cards" && !(step.id === "meet" && r?.incomingId === me) })
  }
  return out
}
