import { reducer } from "../data/store"
import { CHAPTERS, REQUIRED_READING } from "../data/learning/content"
import { REQUIRED_CARD } from "../data/learning/progress"
import { handoverLeadId } from "../lib/handoverSteps"
import { seasonRecord, type HandoffAction } from "../data/handoff"
import type { DemoState, RoleHandoff } from "../data/types"

/**
 * Shared test steps for the five-step handover (docs/feedback-fix/HANDOFF_FIVE_STEP_CONTRACT.md). They go through the reducer as the
 * right person for each step (the lead names and marks the one-on-one, the next officer confirms it), so tests that only need "a
 * finished handover" keep checking what they protect instead of the old interview, handbook and approval steps.
 */
export const act = (s: DemoState, action: HandoffAction) => reducer(s, { type: "handoffAction", action })
export const as = (s: DemoState, viewerId: string): DemoState => ({ ...s, viewerId })
export const REQUIRED_CARD_IDS = CHAPTERS.flatMap(c => c.cards.map(card => card.id)).filter(id => REQUIRED_CARD.test(id))
export type NamedSuccessor = { kind: "new"; name: string } | { kind: "existing"; personId: string }

/**
 * A club-wide season, as the removed six-step `start` action opened it (2026-11-29, contract decisions 2–3): old saves still carry
 * one, so tests that need it build the saved shape directly. Every role gets an empty record; nothing else changes.
 */
export const oldSeason = (s: DemoState, to = "2026-11-21"): DemoState =>
  ({ ...s, handoff: { id: `season:${s.today}`, from: s.today, to, roleIds: s.roles.map(r => r.id) }, handoffRoles: s.roles.map(seasonRecord) })

/** Patch one role's saved record directly (old-save fields such as the interview, handbook or read-back that no action writes now). */
export const withRecord = (s: DemoState, roleId: string, patch: Partial<RoleHandoff>): DemoState =>
  ({ ...s, handoffRoles: s.handoffRoles.map(r => r.roleId === roleId ? { ...r, ...patch } : r) })

/** The person's learning set directly: every required reading and every required card (the learnAction reducer is tested elsewhere). */
export const learnedAll = (s: DemoState, personId: string): DemoState =>
  ({ ...s, learning: { ...(s.learning ?? {}), [personId]: { read: REQUIRED_READING.map(r => r.id), known: [...REQUIRED_CARD_IDS] } } })

/** The next officer named in the role's open round, if any (a finished round's successor does not count). */
export const incomingFor = (s: DemoState, roleId: string) => s.handoffRoles.find(h => h.roleId === roleId && !h.completed)?.incomingId ?? null

/**
 * Steps 1–4 done for one role: the next officer named (unless already named), all readings and cards known, the one-on-one marked
 * by the lead and confirmed by the next officer. The viewer is the lead afterwards, ready to confirm the handover.
 */
export function readyToHandOver(s0: DemoState, roleId: string, successor: NamedSuccessor = { kind: "new", name: "Taylor Example" }): DemoState {
  const lead = handoverLeadId(s0, roleId)
  if (!lead) throw new Error(`No handover lead for ${roleId}`)
  let s = as(s0, lead)
  if (!incomingFor(s, roleId)) s = act(s, { kind: "setIncoming", roleId, successor })
  const who = incomingFor(s, roleId)
  if (!who) throw new Error(`Could not name the next officer for ${roleId}`)
  s = learnedAll(s, who)
  s = act(s, { kind: "meetDone", roleId })
  s = act(as(s, who), { kind: "meetConfirm", roleId })
  return as(s, lead)
}

/** All five steps: ready, then the lead confirms the handover. The viewer is whoever the reducer leaves (the lead, unless they left). */
export function handOver(s: DemoState, roleId: string, successor?: NamedSuccessor): DemoState {
  return act(readyToHandOver(s, roleId, successor), { kind: "complete", roleId })
}
