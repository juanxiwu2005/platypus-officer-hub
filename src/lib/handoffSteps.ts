import type { DemoState, RoleHandoff } from "../data/types"
import { progressOf, READING_IDS, REQUIRED_CARD, REQUIRED_CARD_COUNT } from "../data/learning/progress"
import { handoffQuestions } from "./handoffQuestions"

/**
 * Handoff in six steps per role (Juanxi 2026-11-29, after reviews from a new officer's and the president's side):
 * name the next officer, fill the gaps, learn the rules, meet and shadow, hand over, first 30 days.
 * One list of steps for the role card and its panel; the season dates and the five-stage timeline are gone from the screen.
 * Steps 2–4 can run side by side; only "Hand over" waits for a confirmed handbook (the reducer enforces that).
 */
export const STEP_IDS = ["name", "gaps", "learn", "meet", "handover", "first30"] as const
export type StepId = typeof STEP_IDS[number]
export const STEP_TITLES: Record<StepId, string> = {
  name: "Name the next officer",
  gaps: "Fill the gaps",
  learn: "Learn the rules",
  meet: "Meet and shadow",
  handover: "Hand over",
  first30: "First 30 days",
}
export type Actor = "president" | "outgoing" | "incoming"
export interface HandoffStep {
  id: StepId
  title: string
  actor: Actor
  /** The person who does this step, when known. */
  actorId: string | null
  done: boolean
  /** True when the viewer can act on this step now. */
  mine: boolean
  /** A short "what is left" for the role card, e.g. "reading 2/6". */
  detail: string
}

const presidentId = (s: DemoState) => s.roles.find(r => r.fn === "president")?.holderId ?? null

export function learnCounts(s: DemoState, personId: string | null) {
  const p = personId ? progressOf(s, personId) : { read: [], known: [] }
  return { read: p.read.length, readings: READING_IDS.length, cards: p.known.filter(id => REQUIRED_CARD.test(id)).length, required: REQUIRED_CARD_COUNT }
}

export function handoffSteps(s: DemoState, roleId: string, lead: boolean): HandoffStep[] {
  const role = s.roles.find(r => r.id === roleId)
  const r: RoleHandoff | undefined = s.handoffRoles.find(x => x.roleId === roleId)
  const me = s.viewerId
  const outgoingId = r?.outgoingId ?? role?.holderId ?? null
  // A role nobody holds has nobody to fill the gaps, so the president does it (as in the reducer).
  const gapsBy = outgoingId ?? presidentId(s)
  const incomingId = r?.incomingId ?? null
  const completed = !!r?.completed
  const open = r && !completed ? handoffQuestions(s, r).filter(q => q.status === "open").length : 0
  const learn = learnCounts(s, incomingId)
  const learned = !!incomingId && learn.read >= learn.readings && learn.cards >= learn.required
  const isMe = (id: string | null) => !!id && id === me
  const step = (id: StepId, actor: Actor, actorId: string | null, done: boolean, mine: boolean, detail: string): HandoffStep => ({ id, title: STEP_TITLES[id], actor, actorId, done, mine: mine && !done, detail })
  return [
    step("name", "president", presidentId(s), !!incomingId || completed, lead && !completed, "name the next officer"),
    step("gaps", "outgoing", gapsBy, completed || !!r?.confirmed, !!r && !completed && (isMe(outgoingId) || (lead && !outgoingId)), open ? `${open} question${open === 1 ? "" : "s"} open` : r?.entries.length ? "confirm the handbook" : "fill the gaps"),
    step("learn", "incoming", incomingId, learned, isMe(incomingId), learn.read < learn.readings ? `reading ${learn.read}/${learn.readings}` : `cards ${learn.cards}/${learn.required}`),
    step("meet", "incoming", incomingId, completed || !!r?.readBack, isMe(incomingId) && !!r?.entries.length, "read the handbook"),
    step("handover", "president", presidentId(s), completed, lead && !!r?.confirmed, r?.approved ? "finish the handoff" : "approve and hand over"),
    step("first30", "incoming", incomingId, !!r?.reviewed, completed && isMe(incomingId), "first 30 days"),
  ]
}

/** The step the panel opens on: the first not done. */
export const currentStep = (steps: HandoffStep[]) => Math.max(0, steps.findIndex(x => !x.done))

/**
 * One line for the role card: who acts next and on what. The viewer's own open step comes first ("You: …"); otherwise the first
 * step not done, by the first name of whoever does it. Learning does not hold the line once the president can approve.
 */
export function nextLine(s: DemoState, steps: HandoffStep[]): { text: string; mine: boolean; done: boolean } {
  if (steps.every(x => x.done) || steps[4].done && steps[5].done) return { text: "Handed over", mine: false, done: true }
  const mine = steps.find(x => x.mine)
  if (mine) return { text: `You: ${mine.detail}`, mine: true, done: false }
  const next = steps.find(x => !x.done)!
  const name = s.people.find(p => p.id === next.actorId)?.name.split(" ")[0]
  return { text: next.actorId ? `${name ?? "Someone"}: ${next.detail}` : next.actor === "incoming" ? "Waiting for the next officer" : next.detail, mine: false, done: false }
}

/**
 * Which roles a person sees on Handoff: the president and vice president see all; everyone else sees only the roles they are
 * handing over or taking over (Juanxi 2026-11-28: a non-president cannot see other roles' handoff status).
 */
export function visibleRoleIds(s: DemoState, lead: boolean): string[] {
  if (lead) return s.roles.map(r => r.id)
  const me = s.viewerId
  return s.roles.filter(role => {
    const r = s.handoffRoles.find(x => x.roleId === role.id)
    return role.holderId === me || r?.outgoingId === me || r?.incomingId === me
  }).map(r => r.id)
}

/**
 * Finishing the President handoff passes the president's rights to the next president, who then approves the rest.
 * So the President role goes last: while another role in this round is not handed over yet, it waits.
 */
export function presidentWaitsFor(s: DemoState, roleId: string): string[] {
  const role = s.roles.find(r => r.id === roleId)
  if (role?.fn !== "president") return []
  return s.handoffRoles.filter(h => h.roleId !== roleId && !h.completed).map(h => s.roles.find(r => r.id === h.roleId)?.displayName).filter((n): n is string => !!n)
}
