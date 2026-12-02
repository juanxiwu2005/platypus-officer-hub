import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { RULES_VISIBLE } from "../../routes";
import { useStore } from "../../data/store";
import { CHAPTERS } from "../../data/learning/content";
import { CardDeck, ChapterList, ReadingList } from "../../components/learn";
import { handoverLeadId } from "../../lib/handoverSteps";
import { fmtLong } from "../../lib/dates";
import { useReadings } from "./useReadings";
import { ClubChecklist } from "./ClubChecklist";
const REQUIRED = CHAPTERS.filter(c => c.required);
const REQUIRED_CARDS = REQUIRED.flatMap(c => c.cards.map(card => card.id));
export default function LearnSteps({ roleId, step, readOnly }) {
    if (step === "read")
        return readOnly ? _jsx(ReadDone, {}) : _jsx(ReadStep, {});
    if (step === "cards")
        return readOnly ? _jsx(CardsDone, {}) : _jsx(CardsStep, {});
    return _jsx(MeetStep, { roleId: roleId });
}
/** Step 2 once done: the club's readings (links still open), with no "I read this" toggles. The count is in the step's heading. */
function ReadDone() {
    const { items } = useReadings();
    return _jsx("div", { className: "lp-step stack", "data-testid": "learn-read-done", children: _jsx(ReadingList, { handover: true, readOnly: true, items: items, onToggle: () => { } }) });
}
/** Step 3 once done: each required chapter's count, with no card deck. */
function CardsDone() {
    const { known, readIds, titles } = useReadings();
    return _jsxs("div", { className: "lp-step stack", "data-testid": "learn-cards-done", children: [_jsx(ChapterList, { chapters: REQUIRED, known: known, readIds: readIds, readingTitles: titles, onOpen: () => { }, countInWords: true, readOnly: true }), RULES_VISIBLE && _jsxs("p", { className: "small muted", children: ["Practice any time in ", _jsx(Link, { to: "/rules?view=study", children: "Rules \u2192 Study" }), "."] })] });
}
/**
 * Step 2: the club's readings (Settings → Onboarding; default the six school documents), each with its link (a new tab), its
 * one-line why and an "I read this" toggle that opens once its link was opened (open first, 2026-11-30).
 */
function ReadStep() {
    const { items, onOpen, onToggle } = useReadings();
    const n = items.filter(item => item.read).length;
    return _jsxs("div", { className: "lp-step stack", "data-testid": "learn-read", children: [_jsx("p", { className: "lp-step-count", role: "status", "data-testid": "learn-read-count", children: `${n} of ${items.length} read` }), _jsx(ReadingList, { handover: true, items: items, onOpen: onOpen, onToggle: onToggle })] });
}
/** Step 3: the required chapters with their counts; a chapter opens the card deck (Know it / Again). */
function CardsStep() {
    const { known, readIds, titles, readFirst, dispatch } = useReadings();
    const [open, setOpen] = useState(null);
    const n = REQUIRED_CARDS.filter(id => known.has(id)).length;
    const chapter = open ? REQUIRED.find(c => c.id === open) : undefined;
    return _jsxs("div", { className: "lp-step stack", "data-testid": "learn-cards", children: [_jsx("p", { className: "lp-step-count", role: "status", "data-testid": "learn-cards-count", children: `${n} of ${REQUIRED_CARDS.length} cards known` }), _jsx(ChapterList, { chapters: REQUIRED, known: known, readIds: readIds, readingTitles: titles, onOpen: setOpen, countInWords: true }), chapter && _jsx(CardDeck, { chapter: chapter, known: known, onClose: () => setOpen(null), onMark: (cardId, k) => dispatch({ type: "learnAction", action: { kind: "card", cardId, known: k } }), readFirst: readFirst(chapter) })] });
}
/**
 * Step 4, the next officer's side: the planned day (the lead chooses it), where the step stands, and "Confirm" once the lead has
 * marked "We talked". The reducer (W1) accepts meetConfirm from the named next officer only, after presidentOn.
 */
function MeetStep({ roleId }) {
    const { state, dispatch } = useStore();
    const line = useRef(null);
    const stateId = useId();
    const record = state.handoffRoles.find(r => r.roleId === roleId);
    const m = record?.meeting;
    const leadId = handoverLeadId(state, roleId);
    const presidentId = state.roles.find(r => r.fn === "president")?.holderId ?? null;
    // "The president" unless someone else acts as the president (the vice president, for the President role).
    const lead = leadId && leadId !== presidentId ? state.people.find(p => p.id === leadId)?.name.split(" ")[0] ?? "The president" : "The president";
    const mine = !!record?.incomingId && record.incomingId === state.viewerId;
    const canConfirm = mine && !record?.completed && !!m?.presidentOn && !m.incomingOn;
    const status = m?.incomingOn ? `You confirmed on ${fmtLong(m.incomingOn)}.`
        : m?.presidentOn ? `${lead} marked it done on ${fmtLong(m.presidentOn)}. Confirm that you talked.`
            : `${lead} marks it once you have talked.`;
    const confirm = () => {
        dispatch({ type: "handoffAction", action: { kind: "meetConfirm", roleId } });
        line.current?.focus();
    };
    return _jsxs("div", { className: "lp-step stack", "data-testid": "learn-meet", children: [_jsx("p", { "data-testid": "learn-meet-day", children: m?.on ? _jsxs(_Fragment, { children: ["Planned for ", _jsx("b", { children: fmtLong(m.on) })] }) : "No day planned yet." }), _jsx("p", { className: "lp-step-count", role: "status", ref: line, tabIndex: -1, id: stateId, "data-testid": "learn-meet-state", children: status }), mine && _jsx(ClubChecklist, { roleId: roleId }), !m?.incomingOn && _jsx("div", { className: "ctl-row", children: _jsx("button", { type: "button", className: "btn btn-primary", disabled: !canConfirm, "aria-describedby": stateId, onClick: confirm, "data-testid": "learn-meet-confirm", children: "Confirm" }) })] });
}
