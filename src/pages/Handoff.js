import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { RULES_VISIBLE } from "../routes";
import { PageHead } from "../components/Page";
import { useStore } from "../data/store";
import { currentHandoverStep, handoverDoneCount, handoverLeadId, handoverLine, handoverSteps, HANDOVER_STEP_IDS, myIncomingRoleId, visibleHandoverRoleIds } from "../lib/handoverSteps";
import { checklistCount, checklistItems } from "../lib/handoverChecklist";
import { Avatar, Empty } from "../components/ui";
import "../styles/fb-12-handover.css";
/** The five bar labels, shown once above the list. "Hand over" is two words on purpose: it is the verb, as in the step's button. */
const BAR_LABELS = { name: "Name", read: "Read", cards: "Cards", meet: "Meet", handover: "Hand over" };
/**
 * Handoff board (Juanxi 2026-11-29, five steps): one row per role the viewer may see, with who hands over to whom, a five-part bar,
 * one line saying who acts next, and the lead's single action when it is theirs. Rows that need the viewer come first. The role's
 * own page (/handoff/<roleId>) holds the steps. A next officer who sees only the role they take over goes straight to its page.
 * The board is the Handoff half of Playbook: its page head (also on the empty state) carries the "Experience | Handoff" switch.
 */
export default function Handoff() {
    const { state, dispatch } = useStore();
    const [params] = useSearchParams();
    // After a row's action its button is gone: focus goes to that row's line, which says what happens next (WCAG 2.4.3).
    const lines = useRef({});
    const focusRow = useRef(null);
    useEffect(() => {
        const id = focusRow.current;
        if (!id)
            return;
        focusRow.current = null;
        lines.current[id]?.focus();
    });
    // Old links to the former "My path" view open the study page in Rules.
    if (RULES_VISIBLE && (params.get("view") === "path" || params.get("station")))
        return _jsx(Navigate, { to: "/rules?view=study", replace: true });
    const mine = myIncomingRoleId(state);
    const visibleIds = visibleHandoverRoleIds(state);
    // Only when their own role is all they can see: a next officer who also holds a role (or leads) keeps the board.
    if (mine && visibleIds.length === 1)
        return _jsx(Navigate, { to: `/handoff/${encodeURIComponent(mine)}`, replace: true });
    const me = state.viewerId;
    const visible = new Set(visibleIds);
    const rows = state.roles.map((role, i) => { const steps = handoverSteps(state, role.id); return { role, i, steps, line: handoverLine(state, steps) }; })
        .filter(c => visible.has(c.role.id))
        .sort((a, b) => Number(b.line.mine) - Number(a.line.mine) || Number(a.line.done) - Number(b.line.done) || a.i - b.i);
    const act = (roleId, action) => { focusRow.current = roleId; dispatch({ type: "handoffAction", action }); };
    if (!rows.length)
        return _jsxs(_Fragment, { children: [_jsx(PageHead, { path: "/handoff" }), _jsxs(Empty, { children: ["Nothing to hand over for you right now.", RULES_VISIBLE && _jsxs(_Fragment, { children: [" ", _jsx(Link, { to: "/rules?view=study", children: "Study the club rules" }), " any time."] })] })] });
    return _jsxs("div", { className: "hand-page", children: [_jsx(PageHead, { path: "/handoff" }), _jsxs("div", { className: "hand-board", "data-testid": "role-handbooks", children: [_jsx("div", { className: "hand-head", "aria-hidden": "true", "data-testid": "hand-labels", children: _jsx("span", { className: "hand-labels", children: HANDOVER_STEP_IDS.map(id => _jsx("span", { children: BAR_LABELS[id] }, id)) }) }), _jsx("ul", { className: "hand-list", "aria-label": "Role handovers", children: rows.map(({ role, steps, line }) => {
                            const r = state.handoffRoles.find(x => x.roleId === role.id);
                            const outId = r?.completed ? r.outgoingId : (r?.outgoingId ?? role.holderId);
                            const out = state.people.find(p => p.id === outId);
                            const inc = state.people.find(p => p.id === r?.incomingId);
                            const done = handoverDoneCount(steps);
                            const at = currentHandoverStep(steps);
                            const isLead = handoverLeadId(state, role.id) === me;
                            const outgoingView = !isLead && !line.done && !!outId && outId === me;
                            const step = steps.find(x => x.mine);
                            const to = `/handoff/${encodeURIComponent(role.id)}`;
                            // The lead's one action: name (on the role page), "We talked", "Confirm the handover", or, once the round is finished,
                            // "Start a new handover" (the finished round stays in handoffHistory). Nobody else acts from the board.
                            const action = !isLead ? null
                                : line.done && r?.completed ? _jsx("button", { type: "button", className: "btn small", onClick: () => act(role.id, { kind: "startRole", roleId: role.id }), children: "Start a new handover" })
                                    : !step ? null
                                        : step.id === "name" ? _jsx(Link, { className: "btn small btn-primary", to: to, children: "Name\u2026" })
                                            : step.id === "meet" ? _jsx("button", { type: "button", className: "btn small btn-primary", onClick: () => act(role.id, { kind: "meetDone", roleId: role.id }), children: "We talked" })
                                                : step.id === "handover" ? _jsx("button", { type: "button", className: "btn small btn-primary", onClick: () => act(role.id, { kind: "complete", roleId: role.id }), children: "Confirm the handover" })
                                                    : null;
                            const text = outgoingView ? `${inc ? `${inc.name.split(" ")[0]} is on step ${at + 1} of 5.` : "No next officer yet."}` : line.text;
                            // The club checklist's count (HANDOVER_CHECKLIST_CONTRACT.md §4), for the row's lead and next officer only, while items are
                            // open, also after the handover. It never blocks anything; there is no count without a checklist.
                            const club = isLead || (!!r?.incomingId && r.incomingId === me) ? checklistCount({ checklist: checklistItems(state, role.id) }) : null;
                            return _jsxs("li", { className: "hand-row", "data-mine": line.mine ? "true" : undefined, "data-testid": `hand-row-${role.id}`, children: [_jsxs(Link, { className: "hand-role", to: to, children: [role.displayName, _jsx("span", { className: "sr-only", children: " handover" })] }), _jsx("span", { className: "hand-people", role: "img", "aria-label": `${out?.name ?? "Open role"} to ${inc?.name ?? "next officer not named yet"}`, children: _jsxs("span", { "aria-hidden": "true", children: [_jsx(Avatar, { name: out?.name, title: out?.name ?? "Open role" }), _jsx("svg", { viewBox: "0 0 40 12", children: _jsx("path", { d: "M2 6h32M28 1l6 5-6 5", fill: "none", stroke: "currentColor", strokeWidth: "1.6", strokeLinecap: "round", strokeLinejoin: "round" }) }), _jsx(Avatar, { name: inc?.name, title: inc?.name ?? "Next officer not named yet" })] }) }), _jsx("span", { className: "hand-bar", role: "img", "aria-label": line.done ? line.text : `${done} of 5 steps done`, "data-testid": "hand-bar", children: steps.map((x, i) => _jsx("i", { "data-part": x.done ? "done" : i === at ? "current" : "todo" }, x.id)) }), _jsxs("span", { className: "hand-line", "data-testid": "handoff-next", tabIndex: -1, ref: el => { lines.current[role.id] = el; }, children: [text, club && club.done < club.total && _jsxs(_Fragment, { children: [" ", _jsxs("span", { className: "hand-club", role: "img", "aria-label": `${club.done} of ${club.total} club items ticked`, "data-testid": "hand-club", children: ["Club ", club.done, "/", club.total] })] })] }), _jsx("span", { className: "hand-act", children: outgoingView ? _jsx(Link, { className: "btn small", to: "/playbook", children: "Leave tips in Playbook" }) : action })] }, role.id);
                        }) })] })] });
}
