import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { changePlaybook, liveQuestion, MAX_ANSWERS, MAX_QUESTIONS, PLAYBOOK_CATEGORIES, playbookOf, playbookRights, playbookSettings } from "../../data/playbook";
/** The viewer's rights come from the model (playbookRights), so the page never offers what the reducer would refuse. */
export function playbookViewer(s) {
    const rights = playbookRights(s);
    return { id: s.viewerId, officer: rights.write, lead: rights.lead, manage: rights.manage, canVote: rights.vote, canMarkRead: rights.markRead };
}
/** The store action for a Playbook action. */
export const playbookDispatch = (a) => ({ type: "playbookAction", action: a });
/**
 * Runs the model reducer on `actions` before they are sent (it is pure), so a save the model would refuse keeps its form open with
 * a short reason instead of closing and losing the text. Returns the state after all of them, or the reason for the first refusal.
 */
export function previewPlaybook(s, actions) {
    let next = s;
    for (const a of actions) {
        const after = changePlaybook(next, a);
        if (after === next)
            return { next: null, error: refusal(next, a) };
        next = after;
    }
    return { next, error: null };
}
function refusal(s, a) {
    const p = playbookOf(s);
    if ((a.kind === "addQuestion" && p.questions.length >= MAX_QUESTIONS) || (a.kind === "addAnswer" && p.answers.length >= MAX_ANSWERS))
        return "Not saved: the Playbook is full.";
    if (a.kind === "addAnswer" && !liveQuestion(p, a.questionId))
        return "Not saved: this question is no longer listed.";
    return "Not saved: you can't add this to the Playbook.";
}
/** Moves the focus once the page has rendered the change (a removed control would otherwise leave it on the page body). */
export const focusSoon = (target) => requestAnimationFrame(() => target()?.focus());
/** A question row's own button (the toggle). */
export const rowButton = (questionId) => document.getElementById(`pb-q-${questionId}`);
/** The seven universal categories, then the club's own. */
export const categoriesOf = (s) => [...PLAYBOOK_CATEGORIES, ...(playbookOf(s).categories ?? [])];
export const categoryLabel = (s, id) => categoriesOf(s).find(c => c.id === id)?.label ?? id;
/** The visible names of the three answer kinds (Juanxi, 2026-11-26); the stored kinds stay rule, club and experience. */
export const KIND_LABEL = { rule: "School rule", club: "Club rule", experience: "Tip" };
/** Who the managers are, in a sentence ("… can edit or delete a club rule"). */
export const MANAGER_WHO = { president: "the president", lead: "the president or VP", officers: "any current officer" };
export const managerWho = (s) => MANAGER_WHO[playbookSettings(s).managers];
export const capital = (t) => t.charAt(0).toUpperCase() + t.slice(1);
/** The answer type's own line in Details: who may change it, as Settings › Playbook has it. */
export function permissionLine(s, kind) {
    const who = capital(managerWho(s));
    if (kind === "rule")
        return "School rules come from the school's own documents. Nobody edits them here; report a mistake instead.";
    if (kind === "club")
        return `${who} can edit or delete a club rule.`;
    return playbookSettings(s).ownTips ? `The author can edit a tip. ${who} can edit or delete any tip.` : `${who} can edit or delete a tip.`;
}
export const REASON_LABEL = { outdated: "Out of date", untrue: "Not true", missing: "Missing a step", other: "Other" };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-09-08" → "Sep 2026" (no time zone involved). */
export const monthLabel = (iso) => {
    const [y, m] = iso.split("-");
    const i = Number(m) - 1;
    return MONTHS[i] ? `${MONTHS[i]} ${y}` : "";
};
/** Long dates in Details ("Sep 8, 2026"), no time zone involved. */
export const dayLabel = (iso) => {
    const [y, m, d] = iso.split("-");
    const i = Number(m) - 1;
    return MONTHS[i] && d ? `${MONTHS[i]} ${Number(d)}, ${y}` : "";
};
export const ThumbUp = () => _jsx("svg", { viewBox: "0 0 24 24", "aria-hidden": "true", focusable: "false", children: _jsx("path", { d: "M7 10v11H3V10zM7 10l4-7c1.7 0 3 1.3 3 3v3h5.5a2 2 0 012 2.3l-1.4 8A2 2 0 0118.1 21H7" }) });
export const ThumbDown = () => _jsx("svg", { viewBox: "0 0 24 24", "aria-hidden": "true", focusable: "false", children: _jsx("path", { d: "M17 14V3h4v11zM17 14l-4 7c-1.7 0-3-1.3-3-3v-3H4.5a2 2 0 01-2-2.3l1.4-8A2 2 0 015.9 3H17" }) });
export const Chevron = () => _jsx("svg", { className: "pb-chev", viewBox: "0 0 20 20", "aria-hidden": "true", focusable: "false", children: _jsx("path", { d: "M7 4l6 6-6 6" }) });
export const Spark = () => _jsx("svg", { viewBox: "0 0 20 20", "aria-hidden": "true", focusable: "false", children: _jsx("path", { d: "M10 2.5l1.6 4.4 4.4 1.6-4.4 1.6L10 14.5l-1.6-4.4L4 8.5l4.4-1.6zM15.5 13l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z" }) });
export const Dots = () => _jsxs("svg", { className: "pb-dots", viewBox: "0 0 20 20", "aria-hidden": "true", focusable: "false", children: [_jsx("circle", { cx: "4.5", cy: "10", r: "1.6" }), _jsx("circle", { cx: "10", cy: "10", r: "1.6" }), _jsx("circle", { cx: "15.5", cy: "10", r: "1.6" })] });
export function CategorySelect({ state, value, onChange }) {
    return _jsxs("label", { className: "field", children: [_jsx("span", { children: "Category" }), _jsx("select", { value: value, onChange: e => onChange(e.target.value), children: categoriesOf(state).map(c => _jsx("option", { value: c.id, children: c.label }, c.id)) })] });
}
/**
 * Details tells the Playbook page to show a question it just changed (a new question, a new answer, "Answer that one instead"):
 * the page opens the row, widens the list down to it and shows its other answers when `answerId` is one of them.
 */
export const PLAYBOOK_SHOW = "platypus:playbook-show";
export const showInPlaybook = (detail) => window.dispatchEvent(new CustomEvent(PLAYBOOK_SHOW, { detail }));
