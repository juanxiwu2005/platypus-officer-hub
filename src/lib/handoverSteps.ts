import type { DemoState, HandoverMeeting, RoleHandoff } from "../data/types"
import { progressOf, REQUIRED_CARD, REQUIRED_CARD_COUNT } from "../data/learning/progress"
import { handoverReadingIds } from "../data/learning/readings"

/**
 * The five-step handover (Juanxi 2026-11-29; docs/feedback-fix/HANDOFF_FIVE_STEP_CONTRACT.md). One role, five steps in a fixed
 * order: the president names the next officer; the next officer reads the club's documents (the six school documents unless the
 * club changed the list in Settings, 2026-11-30), then flips the 75 required rule cards; the president and the next officer each
 * confirm their one-on-one; the president confirms the handover. A step opens only when every earlier step is done, and the
 * reducer checks the same rules (handoverBlockers), so the numbers on the screen are the real order. For the President role itself
 * the vice president acts as "the president" (decision 6).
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
/** Who does a step: the handover lead (the president, or the vice president for the President role), the next officer, or both. */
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
const vicePresidentIds = (s: DemoState): string[] => s.roles
  .filter(role => role.fn === "vice_president" && s.people.some(person =>
    person.id === role.holderId && person.roleId === role.id && !person.leftOn && !person.incomingFor))
  .map(role => role.holderId!)
const recordOf = (s: DemoState, roleId: string): RoleHandoff | undefined => s.handoffRoles.find(r => r.roleId === roleId)

/**
 * The person who acts as "the president" for this role's handover (steps 1, 4 and 5): the president, except for the President
 * role itself, where the first vice president who holds office acts unless a vice president is the incoming successor.
 */
export function handoverLeadId(s: DemoState, roleId: string): string | null {
  const role = s.roles.find(r => r.id === roleId)
  const president = presidentId(s)
  if (s.memberSnapshot || role?.fn !== "president") return president
  // Amendment §1.7a (2026-11-30): the president leads when a vice president is the named successor.
  const vps = vicePresidentIds(s)
  const incoming = recordOf(s, roleId)?.incomingId
  return incoming && vps.includes(incoming) ? president : vps[0] ?? president
}

/** Shared UI and reducer rule for active members of a hosted club. */
export function mayManageHandover(s: DemoState, roleId: string): boolean {
  const me = s.viewerId
  if (!me) return false
  if (!s.memberSnapshot) return handoverLeadId(s, roleId) === me
  const viewer = s.people.find(person => person.id === me && !person.leftOn && !person.incomingFor)
  const own = viewer && s.roles.find(role => role.id === viewer.roleId && role.holderId === me)
  const target = s.roles.find(role => role.id === roleId)
  if (!own || !target) return false
  if (own.fn === "president") return true
  if (target.fn === "president") return false
  if (own.id === target.id) return true
  const team = s.org.workflowRoleTeams?.[own.id]
  if (team && s.org.workflowRoleTeams?.[target.id] === team) return true
  const visited = new Set([target.id])
  let parent = target.reportsToId
  while (parent && !visited.has(parent)) {
    if (parent === own.id) return true
    visited.add(parent)
    parent = s.roles.find(role => role.id === parent)?.reportsToId
  }
  return false
}

/**
 * Whether the viewer may name this person (a person id, or null for a new person) as the role's next officer (amendment §1.7a):
 * the lead may name anyone but themself; for the President role, only the president may name a vice president. The reducer and
 * the name step's list use the same rule.
 */
export function mayNameSuccessor(s: DemoState, roleId: string, personId: string | null): boolean {
  const me = s.viewerId
  if (!me || personId === me) return false
  if (s.memberSnapshot) return mayManageHandover(s, roleId)
  if (personId && s.roles.find(r => r.id === roleId)?.fn === "president" && vicePresidentIds(s).includes(personId)) return presidentId(s) === me
  return handoverLeadId(s, roleId) === me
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
  const isLead = mayManageHandover(s, roleId)
  const isIncoming = !!incomingId && incomingId === me
  const mineFor: Record<HandoverStepId, boolean> = {
    name: isLead,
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
    if (step) out.push({ roleId, step: step.id, lead: mayManageHandover(s, roleId) && step.id !== "read" && step.id !== "cards" && !(step.id === "meet" && r?.incomingId === me) })
  }
  return out
}
