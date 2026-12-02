import { reducer } from "../data/store";
import { CHAPTERS, REQUIRED_READING } from "../data/learning/content";
import { REQUIRED_CARD } from "../data/learning/progress";
import { handoverLeadId } from "../lib/handoverSteps";
import { seasonRecord } from "../data/handoff";
/**
 * Shared test steps for the five-step handover (docs/feedback-fix/HANDOFF_FIVE_STEP_CONTRACT.md). They go through the reducer as the
 * right person for each step (the lead names and marks the one-on-one, the next officer confirms it), so tests that only need "a
 * finished handover" keep checking what they protect instead of the old interview, handbook and approval steps.
 */
export const act = (s, action) => reducer(s, { type: "handoffAction", action });
export const as = (s, viewerId) => ({ ...s, viewerId });
export const REQUIRED_CARD_IDS = CHAPTERS.flatMap(c => c.cards.map(card => card.id)).filter(id => REQUIRED_CARD.test(id));
/**
 * A club-wide season, as the removed six-step `start` action opened it (2026-11-29, contract decisions 2–3): old saves still carry
 * one, so tests that need it build the saved shape directly. Every role gets an empty record; nothing else changes.
 */
export const oldSeason = (s, to = "2026-11-21") => ({ ...s, handoff: { id: `season:${s.today}`, from: s.today, to, roleIds: s.roles.map(r => r.id) }, handoffRoles: s.roles.map(seasonRecord) });
/** Patch one role's saved record directly (old-save fields such as the interview, handbook or read-back that no action writes now). */
export const withRecord = (s, roleId, patch) => ({ ...s, handoffRoles: s.handoffRoles.map(r => r.roleId === roleId ? { ...r, ...patch } : r) });
/** The person's learning set directly: every required reading and every required card (the learnAction reducer is tested elsewhere). */
export const learnedAll = (s, personId) => ({ ...s, learning: { ...(s.learning ?? {}), [personId]: { read: REQUIRED_READING.map(r => r.id), known: [...REQUIRED_CARD_IDS] } } });
/** The next officer named in the role's open round, if any (a finished round's successor does not count). */
export const incomingFor = (s, roleId) => s.handoffRoles.find(h => h.roleId === roleId && !h.completed)?.incomingId ?? null;
/**
 * Steps 1–4 done for one role: the next officer named (unless already named), all readings and cards known, the one-on-one marked
 * by the lead and confirmed by the next officer. The viewer is the lead afterwards, ready to confirm the handover.
 */
export function readyToHandOver(s0, roleId, successor = { kind: "new", name: "Taylor Example" }) {
    const lead = handoverLeadId(s0, roleId);
    if (!lead)
        throw new Error(`No handover lead for ${roleId}`);
    let s = as(s0, lead);
    if (!incomingFor(s, roleId))
        s = act(s, { kind: "setIncoming", roleId, successor });
    const who = incomingFor(s, roleId);
    if (!who)
        throw new Error(`Could not name the next officer for ${roleId}`);
    s = learnedAll(s, who);
    s = act(s, { kind: "meetDone", roleId });
    s = act(as(s, who), { kind: "meetConfirm", roleId });
    return as(s, lead);
}
/** All five steps: ready, then the lead confirms the handover. The viewer is whoever the reducer leaves (the lead, unless they left). */
export function handOver(s, roleId, successor) {
    return act(readyToHandOver(s, roleId, successor), { kind: "complete", roleId });
}
