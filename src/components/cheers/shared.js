import { addDays, fmtShort, fromISO } from "../../lib/dates";
/**
 * Small helpers shared by the Cheers screens (R1, docs/feedback-fix/CHEERS_R1_CONTRACT.md §5). Display only: every rule
 * (who may send, allowance, term totals, privacy) lives in src/data/cheers.ts.
 */
/** The Monday of the demo week that contains `iso`. */
export const mondayOf = (iso) => addDays(iso, -((fromISO(iso).getDay() + 6) % 7));
export const fullName = (s, id) => s.people.find(p => p.id === id)?.name ?? "A former officer";
export const firstName = (name) => name.split(" ")[0];
export const joinNames = (names) => names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
export const directionOf = (c, viewerId) => c.fromId === viewerId ? "out" : c.toIds.includes(viewerId) ? "in" : "cc";
/** The other side of a cheer, as the viewer sees it: the sender of a received or shared cheer, the recipients of a sent one. */
export const otherIds = (c, viewerId) => directionOf(c, viewerId) === "out" ? c.toIds : [c.fromId];
const firstOf = (s, ids) => { const first = firstName(fullName(s, ids[0])); return ids.length > 1 ? `${first} +${ids.length - 1}` : first; };
export function otherLabel(s, c, viewerId) {
    return firstOf(s, otherIds(c, viewerId));
}
/** The recipients of a cheer by first name ("Jordan", "Jordan +1"), for a shared cheer's row. */
export const recipientsLabel = (s, c) => firstOf(s, c.toIds);
/** Points as people read them: 1,500. */
export const fmtPoints = (n) => n.toLocaleString("en-US");
/**
 * "+250" for a received cheer; "−500" for a sent one (points × recipients, what it cost the sender); a shared cheer shows its
 * points without a sign, since it is neither charged nor credited to the person let know.
 */
export function pointsLabel(c, viewerId) {
    const dir = directionOf(c, viewerId);
    return dir === "out" ? `−${fmtPoints(c.points * c.toIds.length)}` : dir === "in" ? `+${fmtPoints(c.points)}` : fmtPoints(c.points);
}
/** "Today", a weekday earlier this week ("Thu"), or a date ("Oct 14"): short, so Team keeps within its word budget. */
export const dayLabel = (on, today) => on === today ? "Today"
    : on < today && on >= mondayOf(today) ? fromISO(on).toLocaleDateString("en-US", { weekday: "short" }) : fmtShort(on);
export function taskLabel(s, nodeId) {
    if (!nodeId)
        return null;
    return s.nodes.find(n => n.id === nodeId)?.title ?? null;
}
/** A short status message in the shared toast (Layout listens), so it outlives the panel that sent it. */
export function toast(text) {
    window.dispatchEvent(new CustomEvent("platypus:toast", { detail: text }));
}
/**
 * Open Give points in the right rail from a surface that may render outside the rail's provider (Task Details also
 * renders on the standalone task page). Layout listens; with no Layout on screen nothing happens.
 */
export function openGiveCheer(detail) {
    window.dispatchEvent(new CustomEvent("platypus:give-cheer", { detail }));
}
