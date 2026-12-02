import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useStore } from "../../data/store";
import { changeHandoff } from "../../data/handoff";
import { HOME_LEAD_CARD } from "./homeLeadCard";
import { currentHandoverStep, HANDOVER_STEP_IDS, handoverLine, handoverSteps, myHandoverActions, myIncomingRoleId } from "../../lib/handoverSteps";
/**
 * The handover cards on the Reminders home, loaded lazily by HandoverHomeEntry so the card UI stays out of the entry bundle:
 * the next officer's card first, then the lead's card (docs/feedback-fix/HANDOFF_PLACEMENT_CONTRACT.md §4).
 */
export default function HandoverHomeCard() {
    return _jsxs(_Fragment, { children: [_jsx(NextOfficerCard, {}), HOME_LEAD_CARD && _jsx(LeadCard, {})] });
}
/**
 * "You are taking over Treasurer · Step 2 of 5 · Continue" on the next officer's Reminders home, linking to their role page
 * (/handoff/<roleId>).
 */
function NextOfficerCard() {
    const { state } = useStore();
    const roleId = myIncomingRoleId(state);
    if (!roleId)
        return null;
    const role = state.roles.find(r => r.id === roleId)?.displayName ?? "a role";
    // The step the role page opens on, as on the board.
    const n = currentHandoverStep(handoverSteps(state, roleId)) + 1;
    return _jsxs("section", { className: "card lp-home", "aria-label": "Your handover", "data-testid": "handover-home-card", children: [_jsxs("p", { className: "lp-home-text", children: [_jsx("b", { children: `You are taking over ${role}` }), _jsx("span", { className: "muted", children: ` · Step ${n} of ${HANDOVER_STEP_IDS.length}` })] }), _jsx(Link, { className: "btn btn-primary small", to: `/handoff/${encodeURIComponent(roleId)}`, "aria-label": `Continue your ${role} handover`, "data-log-name": "handover-card-continue", children: "Continue" })] });
}
/** At most this many rows on the home (the seed club has five roles); the rest are counted in "All handovers (n more)", for the home word budget (contract §4). */
const LEAD_CARD_ROWS = 5;
/**
 * "Handover · 3 things for you": the lead's own open handover steps (name the next officer, We talked, Confirm the handover),
 * one row per role with the role, the board's line and the board's single action, dispatched the same way (src/pages/Handoff.tsx).
 * After "We talked" or "Confirm the handover" the row leaves the card: focus moves to the next row's action, or to the heading
 * when none is left, where the card then says "done for now" until the viewer leaves the page (WCAG 2.4.3).
 */
function LeadCard() {
    const { state, dispatch } = useStore();
    const actions = myHandoverActions(state).filter(a => a.lead);
    const [shownFor, setShownFor] = useState(null);
    if (actions.length && state.viewerId && shownFor !== state.viewerId)
        setShownFor(state.viewerId);
    const heading = useRef(null);
    const buttons = useRef([]);
    const focusAt = useRef(null);
    useEffect(() => {
        const i = focusAt.current;
        if (i === null)
            return;
        focusAt.current = null;
        const rows = buttons.current.slice(0, Math.min(actions.length, LEAD_CARD_ROWS));
        (rows[i] ?? rows[rows.length - 1] ?? heading.current)?.focus();
    });
    if (!actions.length && shownFor !== state.viewerId)
        return null;
    // Focus moves only after an action the store takes: a refused one (the state would stay the same) arms nothing, so focus does
    // not jump on a later, unrelated render. The same pure rule the store's reducer applies (changeHandoff).
    const act = (i, action) => {
        focusAt.current = changeHandoff(state, action) === state ? null : i;
        dispatch({ type: "handoffAction", action });
    };
    const shown = actions.slice(0, LEAD_CARD_ROWS);
    const more = actions.length - shown.length;
    const title = actions.length ? `Handover · ${actions.length === 1 ? "1 thing" : `${actions.length} things`} for you` : "Handover · done for now";
    return _jsxs("section", { className: "card hp-home", "aria-labelledby": "hp-home-h", "data-testid": "handover-lead-card", children: [_jsx("h2", { id: "hp-home-h", ref: heading, tabIndex: -1, children: title }), shown.length > 0 && _jsx("ul", { className: "hp-home-list", children: shown.map((a, i) => _jsx(LeadRow, { a: a, slot: el => { buttons.current[i] = el; }, onAct: action => act(i, action) }, a.roleId)) }), _jsx("p", { className: "hp-home-foot", children: _jsx(Link, { to: "/handoff", "data-testid": "handover-lead-all", "data-log-name": "handover-card-all", children: more > 0 ? `All handovers (${more} more)` : "All handovers" }) })] });
}
function LeadRow({ a, slot, onAct }) {
    const { state } = useStore();
    const role = state.roles.find(r => r.id === a.roleId)?.displayName ?? "Role";
    // A name row's line ("You: name the next officer") repeats its button, so only We talked and Confirm rows have one.
    const line = a.step === "name" ? null : handoverLine(state, handoverSteps(state, a.roleId)).text;
    const to = `/handoff/${encodeURIComponent(a.roleId)}`;
    // The board's row action; each accessible name starts with the button's text and adds the role. The role's name is club-typed
    // text (Settings), so the interaction log records a fixed name instead (data-log-name).
    const action = a.step === "name" ? _jsx(Link, { ref: slot, className: "btn small btn-primary", to: to, "aria-label": `Name… the next ${role}`, "data-log-name": "handover-card-name", children: "Name\u2026" })
        : a.step === "meet" ? _jsx("button", { ref: slot, type: "button", className: "btn small btn-primary", "aria-label": `We talked: ${role}`, "data-log-name": "handover-card-met", onClick: () => onAct({ kind: "meetDone", roleId: a.roleId }), children: "We talked" })
            : a.step === "handover" ? _jsx("button", { ref: slot, type: "button", className: "btn small btn-primary", "aria-label": `Confirm the handover: ${role}`, "data-log-name": "handover-card-confirm", onClick: () => onAct({ kind: "complete", roleId: a.roleId }), children: "Confirm the handover" })
                : null;
    return _jsxs("li", { className: "hp-home-row", "data-testid": `handover-lead-row-${a.roleId}`, children: [_jsx("span", { className: "hp-home-role", children: role }), line && _jsx("span", { className: "hp-home-line", children: line }), action] });
}
