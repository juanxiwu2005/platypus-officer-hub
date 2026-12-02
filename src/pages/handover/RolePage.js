import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { PageHead } from "../../components/Page";
import { useStore } from "../../data/store";
import { useRail } from "../../components/rail/RailContext";
import { isOfficer } from "../../data/permissions";
import { invitationEmailProblem, takingOver } from "../../data/handoff";
import { composeUrl } from "../../lib/nudges";
import { validDate } from "../../lib/commands";
import { Avatar, Empty } from "../../components/ui";
import { addDays, fmtLong, fmtShort } from "../../lib/dates";
import { commonMeetingSlots } from "../../engine/team";
import { roleDossier } from "../../lib/roleDossier";
import { withSourceNames } from "../../lib/sourceNames";
import { currentHandoverStep, handoverBlockers, handoverLeadId, handoverLearning, handoverSteps, mayNameSuccessor, myIncomingRoleId, visibleHandoverRoleIds, } from "../../lib/handoverSteps";
import { checklistItems, checklistOpen } from "../../lib/handoverChecklist";
import { ClubChecklist } from "./ClubChecklist";
import "../../styles/fb-12-handover.css";
/** The next officer's reading, cards and half of the one-on-one (W2). Loaded lazily, so the card content never reaches the entry. */
const LearnSteps = lazy(() => import("./LearnSteps"));
const cap = (t) => t ? t[0].toUpperCase() + t.slice(1) : t;
const firstName = (s, id) => s.people.find(p => p.id === id)?.name.split(" ")[0];
const fullName = (s, id) => s.people.find(p => p.id === id)?.name;
/**
 * Focus after an action (WCAG 2.4.3): the button pressed often disappears with the state it changed, so `arm()` before the dispatch
 * and the element under `ref` (a status line with tabIndex -1) takes focus once the new state has rendered.
 */
function useFocusAfter() {
    const ref = useRef(null);
    const armed = useRef(false);
    useEffect(() => {
        if (!armed.current || !ref.current)
            return;
        armed.current = false;
        ref.current.focus();
    });
    return [ref, () => { armed.current = true; }];
}
/** The outgoing officer's open tasks that move to the next officer at the handover (the same set the reducer moves). */
export function tasksThatMove(s, roleId) {
    const role = s.roles.find(r => r.id === roleId);
    const r = s.handoffRoles.find(h => h.roleId === roleId);
    if (!role || r?.completed)
        return [];
    const holder = s.people.find(p => p.id === role.holderId);
    const from = holder?.id ?? r?.outgoingId;
    return s.nodes.filter(n => !!from && n.ownerId === from && n.status !== "done" && (!!holder || n.fn === role.fn));
}
/**
 * One role's handover as a full page (Juanxi 2026-11-29): the five steps as one vertical list. Only the open step is expanded; done
 * steps reopen read-only. Steps 1, 4 and 5 are the lead's (the president, or the vice president for the President role); steps 2–3
 * and the next officer's half of step 4 come from W2's LearnSteps. Every step state comes from src/lib/handoverSteps.ts.
 */
export default function HandoverRolePage({ roleId }) {
    const { state } = useStore();
    const act = useAct();
    const role = state.roles.find(r => r.id === roleId);
    const steps = handoverSteps(state, roleId);
    const current = currentHandoverStep(steps);
    // A step the viewer reopened by hand; it only counts while the page is still on the same open step.
    const [manual, setManual] = useState(null);
    const open = manual && manual.for === current ? manual.at : current;
    const items = useRef([]);
    const seen = useRef(current);
    // After an action (here or in LearnSteps) the open step moves on: bring it into view, without motion when the viewer asks for less.
    useEffect(() => {
        if (seen.current === current)
            return;
        seen.current = current;
        const el = items.current[current];
        if (!el)
            return;
        const reduce = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        el.scrollIntoView?.({ behavior: reduce ? "auto" : "smooth", block: "nearest" });
        const active = document.activeElement;
        if (!active || active === document.body || !active.isConnected)
            el.querySelector(".hand-step-head")?.focus({ preventScroll: true });
    }, [current]);
    const visible = visibleHandoverRoleIds(state);
    // The board sends a next officer who sees only their own role straight to its page, so for them a board link would only bounce
    // back there: they get Playbook instead (the same rule as the Playbook navigation item).
    const showBoardLink = !(myIncomingRoleId(state) && visible.length === 1);
    const wayBack = showBoardLink ? _jsx(Link, { to: "/handoff", children: "All handovers" }) : _jsx(Link, { to: "/playbook", children: "Playbook" });
    if (!role)
        return _jsxs(_Fragment, { children: [_jsx(PageHead, { path: "/handoff", title: "Handover" }), _jsxs(Empty, { children: ["This role no longer exists. ", wayBack] })] });
    if (!visible.includes(roleId))
        return _jsxs(_Fragment, { children: [_jsx(PageHead, { path: "/handoff", title: `${role.displayName} handover` }), _jsxs(Empty, { children: ["Only the president and the officers handing over or taking over follow this handover. ", wayBack] })] });
    const r = state.handoffRoles.find(h => h.roleId === roleId);
    const me = state.viewerId;
    const leadId = handoverLeadId(state, roleId);
    const incomingId = r?.incomingId ?? null;
    const outgoingId = r?.completed ? r.outgoingId : (r?.outgoingId ?? role.holderId);
    const completed = !!r?.completed;
    const isLead = !!leadId && leadId === me;
    const isIncoming = !!incomingId && incomingId === me;
    const isOutgoing = !isLead && !!outgoingId && outgoingId === me;
    const m = r?.meeting;
    const incFirst = firstName(state, incomingId) ?? "The next officer";
    const stateLabel = (x) => {
        if (x.done)
            return "Done";
        if (x.mine)
            return "Your step";
        if (x.locked)
            return "Locked";
        const whoId = x.id === "meet" && m?.presidentOn ? incomingId : x.actorIds[0];
        const who = whoId === me ? undefined : firstName(state, whoId);
        return who ? `Waiting on ${who}` : "Waiting";
    };
    const detailOf = (x, expanded) => {
        if (x.id === "name")
            return completed && !incomingId ? "Left open" : isIncoming ? "You" : fullName(state, incomingId) ?? "Not named yet";
        if (x.id === "meet")
            return meetingDoneLine() ?? (m?.presidentOn ? (isIncoming ? "Waiting for your confirmation" : `Waiting for ${incFirst}'s confirmation`) : m?.on ? `Planned for ${fmtShort(m.on)}` : "No day planned");
        if (x.id === "handover") {
            const verb = incomingId ? "Handed over" : "Left open";
            return completed ? (r?.completedOn ? `${verb} on ${fmtShort(r.completedOn)}` : verb) : "Not yet";
        }
        // Reading and cards: after the handover the counts no longer matter (practice in Rules → Study may untick); while the next
        // officer works on the open step, its live count inside the step is the only one shown.
        if (completed)
            return "Done before the handover";
        if (isIncoming && expanded && !x.done)
            return "";
        return cap(x.detail);
    };
    function meetingDoneLine() {
        if (!m?.presidentOn || !m.incomingOn)
            return completed && !m?.presidentOn ? "Done" : null;
        return `Talked on ${fmtShort(m.presidentOn)}`;
    }
    // The lead may look ahead to steps 4 and 5 once a next officer is named: plan the day, see what will move and why it waits.
    const canOpen = (x) => x.done || !x.locked || (isLead && steps[0].done && !completed && (x.id === "meet" || x.id === "handover"));
    const toggle = (i) => setManual({ at: open === i ? -1 : i, for: current });
    const learn = (step, readOnly = false) => _jsx(Suspense, { fallback: _jsx("p", { className: "small muted", children: "Loading\u2026" }), children: _jsx(LearnSteps, { roleId: roleId, step: step, readOnly: readOnly }) });
    // A done step (and every step after the handover) reopens read-only: nothing there can undo it.
    const bodies = {
        name: () => _jsx(NameStep, { roleId: roleId, isLead: isLead }),
        read: x => isIncoming ? learn("read", x.done) : _jsx(LearnStatus, { roleId: roleId, kind: "read" }),
        cards: x => isIncoming ? learn("cards", x.done) : _jsx(LearnStatus, { roleId: roleId, kind: "cards" }),
        // Both halves of step 4 place the club checklist themselves: before the step's action, as the one-on-one's outline.
        meet: () => isIncoming ? learn("meetIncoming") : _jsx(MeetStep, { roleId: roleId, isLead: isLead, locked: steps[3].locked }),
        handover: () => _jsx(HandoverStepBody, { roleId: roleId, isLead: isLead }),
    };
    return _jsxs("div", { className: "hand-page", "data-testid": "handover-role", children: [showBoardLink && _jsx(Link, { className: "hand-back small", to: "/handoff", children: "All handovers" }), _jsx(PageHead, { path: "/handoff", title: `${role.displayName} handover` }), _jsxs("p", { className: "hand-who", "data-testid": "handoff-who", children: [_jsx("span", { "aria-hidden": "true", children: _jsx(Avatar, { name: fullName(state, outgoingId) }) }), _jsx("span", { children: fullName(state, outgoingId) ?? "Open role" }), _jsx("svg", { viewBox: "0 0 40 12", "aria-hidden": "true", children: _jsx("path", { d: "M2 6h32M28 1l6 5-6 5", fill: "none", stroke: "currentColor", strokeWidth: "1.6", strokeLinecap: "round", strokeLinejoin: "round" }) }), _jsx("span", { className: "sr-only", children: "to" }), _jsx("span", { "aria-hidden": "true", children: _jsx(Avatar, { name: fullName(state, incomingId) }) }), _jsx("span", { children: fullName(state, incomingId) ?? "Next officer not named yet" })] }), completed && _jsxs("p", { className: "good-text", "data-testid": "handed-over", children: [incomingId ? `Handed over to ${fullName(state, incomingId)}` : "Left open", r?.completedOn ? ` on ${fmtLong(r.completedOn)}` : "", "."] }), isLead && !completed && _jsx(InvitePanel, { roleId: roleId }), completed && isLead && _jsx("div", { className: "action-row", children: _jsx("button", { type: "button", className: "btn small", "data-testid": "start-new-handover", onClick: () => act({ kind: "startRole", roleId }), children: "Start a new handover" }) }), isOutgoing && !completed && _jsxs("div", { className: "hand-note", "data-testid": "outgoing-note", children: [_jsx("p", { children: incomingId ? `${incFirst} is on step ${current + 1} of 5.` : "No next officer is named yet." }), _jsx(Link, { className: "btn small", to: "/playbook", children: "Leave tips in Playbook" })] }), _jsx("ol", { className: "hand-steps", "aria-label": "Five steps", children: steps.map((x, i) => {
                    const tone = x.done ? "done" : x.mine ? "mine" : x.locked ? "locked" : "waiting";
                    const expanded = open === i && canOpen(x);
                    const head = _jsxs(_Fragment, { children: [_jsx("span", { className: "hand-step-n", "aria-hidden": "true", children: x.done ? _jsx("svg", { viewBox: "0 0 16 16", focusable: "false", children: _jsx("path", { d: "M3.5 8.5l3 3 6-7", fill: "none", stroke: "currentColor", strokeWidth: "2", strokeLinecap: "round", strokeLinejoin: "round" }) }) : i + 1 }), _jsxs("span", { className: "hand-step-title", children: [_jsxs("span", { className: "sr-only", children: ["Step ", i + 1, ": "] }), x.title] }), _jsx("span", { className: "hand-step-state", "data-testid": `step-state-${x.id}`, children: stateLabel(x) }), _jsx("span", { className: "hand-step-detail", children: detailOf(x, expanded) })] });
                    return _jsxs("li", { ref: el => { items.current[i] = el; }, className: "hand-step", "data-tone": tone, "data-open": expanded ? "true" : undefined, "data-testid": `step-${x.id}`, children: [_jsx("h2", { className: "hand-step-h", children: canOpen(x)
                                    ? _jsx("button", { type: "button", className: "hand-step-head", "aria-expanded": expanded, "aria-controls": `hand-body-${x.id}`, onClick: () => toggle(i), children: head })
                                    : _jsx("span", { className: "hand-step-head", children: head }) }), expanded && _jsx("div", { className: "hand-step-body", id: `hand-body-${x.id}`, children: bodies[x.id](x) })] }, x.id);
                }) }), (isLead || isOutgoing || isIncoming) && _jsx(AboutRole, { roleId: roleId })] });
}
const useAct = () => { const { dispatch } = useStore(); return (action) => dispatch({ type: "handoffAction", action }); };
/** Step 1: the lead names the next officer (a new person or someone already in the club), changes them, or leaves the role open. */
function NameStep({ roleId, isLead }) {
    const { state } = useStore();
    const act = useAct();
    const [who, setWho] = useState("new"), [name, setName] = useState(""), [email, setEmail] = useState(""), [leaving, setLeaving] = useState(false);
    const role = state.roles.find(x => x.id === roleId);
    const r = state.handoffRoles.find(h => h.roleId === roleId);
    const incoming = fullName(state, r?.incomingId);
    const leadFirst = firstName(state, handoverLeadId(state, roleId)) ?? "the president";
    // A role left open can still be handed to someone later: the lead names them here, which opens a new round (B5).
    if (r?.completed && (r.incomingId || !isLead))
        return _jsx("p", { className: "small", children: r.incomingId ? _jsxs(_Fragment, { children: ["Handed to ", _jsx("b", { children: incoming }), "."] }) : "Left open." });
    if (r?.incomingId)
        return _jsxs(_Fragment, { children: [_jsxs("p", { className: "small", children: ["Next officer: ", _jsx("b", { children: incoming }), "."] }), isLead && _jsx("div", { className: "action-row", children: _jsx("button", { type: "button", className: "btn small", onClick: () => act({ kind: "clearIncoming", roleId }), children: "Change next officer" }) })] });
    const presidentId = state.roles.find(x => x.fn === "president")?.holderId;
    // Amendment §1.7a: nobody is offered themself; for the President role only the president may name the vice president, so the
    // president (not the lead there) sees a list with the vice president only. Someone already named for another open handover is
    // not offered either: the reducer refuses a second role for them (takingOver).
    const canNameNew = mayNameSuccessor(state, roleId, null);
    const choices = state.people.filter(p => p.id !== r?.outgoingId && p.id !== role.holderId && !p.incomingFor && p.id !== presidentId && !takingOver(state, p.id, roleId) && mayNameSuccessor(state, roleId, p.id));
    if (!canNameNew && !choices.length)
        return _jsxs("p", { className: "small muted", children: ["Waiting on ", leadFirst, " to name the next officer."] });
    const pick = !canNameNew && who === "new" ? choices[0].id : who;
    const typed = name.trim();
    const taken = pick === "new" && !!typed && state.people.some(p => p.name.toLowerCase() === typed.toLowerCase());
    const typedEmail = email.trim();
    const emailProblem = pick === "new" && typedEmail ? invitationEmailProblem(state, typedEmail) : null;
    const ready = pick === "new" ? !!typed && !taken && !emailProblem : choices.some(p => p.id === pick);
    const vacated = pick !== "new" ? state.roles.find(x => x.holderId === pick && x.id !== roleId) : undefined;
    // The President role always keeps a holder, and a role nobody holds is already open.
    const canLeaveOpen = isLead && role.fn !== "president" && !!role.holderId;
    return _jsxs("form", { className: "form-stack", onSubmit: e => { e.preventDefault(); if (ready)
            act({ kind: "setIncoming", roleId, successor: pick === "new" ? { kind: "new", name: typed, ...(typedEmail ? { email: typedEmail } : {}) } : { kind: "existing", personId: pick } }); }, children: [_jsxs("label", { className: "field", children: [_jsx("span", { children: "Who takes over?" }), _jsxs("select", { value: pick, onChange: e => setWho(e.target.value), children: [canNameNew && _jsx("option", { value: "new", children: "A new person" }), choices.map(p => _jsxs("option", { value: p.id, children: [p.name, " \u00B7 ", isOfficer(p) ? state.roles.find(x => x.id === p.roleId)?.displayName ?? "officer" : "former officer"] }, p.id))] })] }), pick === "new" && _jsxs("label", { className: "field", children: [_jsx("span", { children: "Their name" }), _jsx("input", { name: "incoming-name", maxLength: 80, autoComplete: "off", value: name, onChange: e => setName(e.target.value) })] }), pick === "new" && _jsxs("label", { className: "field", children: [_jsx("span", { children: "Email" }), _jsx("input", { name: "incoming-email", type: "email", inputMode: "email", maxLength: 254, autoComplete: "off", value: email, "aria-invalid": emailProblem ? true : undefined, "aria-describedby": emailProblem ? "hand-email-problem" : undefined, onChange: e => setEmail(e.target.value) })] }), emailProblem && _jsx("p", { className: "small warn-text", id: "hand-email-problem", children: emailProblem }), taken && _jsx("p", { className: "small warn-text", children: "Someone in the club already has this name. Choose them from the list." }), vacated && _jsxs("p", { className: "small warn-text", children: [vacated.displayName, " will be open until someone takes it."] }), _jsxs("div", { className: "action-row", children: [_jsx("button", { type: "submit", className: "btn btn-primary", disabled: !ready, children: "Name" }), canLeaveOpen && !leaving && _jsx("button", { type: "button", className: "btn btn-quiet", onClick: () => setLeaving(true), children: "Leave the role open" })] }), leaving && _jsxs("div", { className: "hand-confirm", role: "group", "aria-label": "Leave the role open", children: [_jsxs("p", { className: "small", children: [role.displayName, " will have no officer, and its open tasks will have no owner."] }), _jsxs("div", { className: "action-row", children: [_jsx("button", { type: "button", className: "btn", onClick: () => act({ kind: "complete", roleId, successor: { kind: "vacant" } }), children: "Leave it open" }), _jsx("button", { type: "button", className: "btn btn-quiet", onClick: () => setLeaving(false), children: "Cancel" })] })] })] });
}
/**
 * The invitation for a new next officer (Juanxi 2026-12-01): a Gmail draft to their email with the club's join link for them
 * (`/join?invite=<club code>&person=<id>`, the same link the founder's Invite screen shares), which opens the member welcome
 * pages where they confirm their name and email and set their reminders. Platypus sends no email itself: the lead sends the draft.
 * In this demo everything lives in one browser, so the link opens their welcome page in this browser only.
 */
function InvitePanel({ roleId }) {
    const { state } = useStore();
    const act = useAct();
    const [copied, setCopied] = useState(null);
    const r = state.handoffRoles.find(h => h.roleId === roleId);
    const p = state.people.find(x => x.id === r?.incomingId);
    if (!p || p.incomingFor !== roleId)
        return null;
    const role = state.roles.find(x => x.id === roleId)?.displayName ?? "a role";
    const first = p.name.split(" ")[0];
    const lead = firstName(state, handoverLeadId(state, roleId)) ?? "";
    const link = `${window.location.origin}${window.location.pathname}#/join?invite=${encodeURIComponent(state.org.inviteCode)}&person=${encodeURIComponent(p.id)}`;
    const subject = `Join ${state.org.name} on Platypus`;
    const body = `Hi ${first},\n\nYou are taking over ${role} in ${state.org.name}. Open this link to confirm your details and set up your reminders:\n${link}\n\n${lead}`;
    const sentOn = p.invitedOn && validDate(p.invitedOn) ? p.invitedOn : null;
    const copy = () => {
        const done = (ok) => setCopied(ok ? "yes" : "no");
        try {
            navigator.clipboard.writeText(link).then(() => done(true), () => done(false));
        }
        catch {
            done(false);
        }
    };
    if (p.setupCompletedOn)
        return _jsxs("p", { className: "small good-text", "data-testid": "invite-status", children: [first, " has joined Platypus."] });
    return _jsxs("div", { className: "hand-invite", "data-testid": "handover-invite", children: [_jsx("p", { className: "small", "data-testid": "invite-status", children: sentOn ? `Invitation sent on ${fmtShort(sentOn)}.` : `Invite ${first} to Platypus.` }), _jsxs("div", { className: "action-row", children: [_jsx("a", { className: "btn small btn-primary", href: composeUrl("email", body, subject, p.email), target: "_blank", rel: "noopener noreferrer", "data-log-name": "handover-invite-email", onClick: () => act({ kind: "invite", roleId }), children: sentOn ? "Send again" : "Send invitation" }), _jsx("button", { type: "button", className: "btn small", "data-log-name": "handover-invite-copy", onClick: copy, children: copied === "yes" ? "Copied" : "Copy link" })] }), copied === "no" && _jsxs("p", { className: "small", "data-testid": "invite-link", children: ["Copy this link: ", _jsx("span", { className: "hand-invite-link", children: link })] })] });
}
/** Steps 2–3 for anyone but the next officer: one read-only line. */
function LearnStatus({ roleId, kind }) {
    const { state } = useStore();
    const r = state.handoffRoles.find(h => h.roleId === roleId);
    if (r?.completed)
        return _jsx("p", { className: "small muted", children: "Done before the handover." });
    const who = firstName(state, r?.incomingId) ?? "The next officer";
    const l = handoverLearning(state, r?.incomingId ?? null);
    return _jsx("p", { className: "small muted", "data-testid": `learn-status-${kind}`, children: kind === "read" ? `${who} has read ${l.read} of ${l.readings} documents.` : `${who} knows ${l.cards} of ${l.required} rule cards.` });
}
/**
 * Step 4 for the lead: an optional day (days when both have shared free time come first, else any date from today) and
 * "We talked", allowed only once steps 1–3 are done. The next officer's half is LearnSteps "meetIncoming".
 * The club checklist ("Go through these together") is the conversation's outline, so it comes after the day and before
 * "We talked" (HANDOVER_CHECKLIST_CONTRACT.md §4); ClubChecklist itself decides whether this viewer sees it.
 */
function MeetStep({ roleId, isLead, locked }) {
    const { state } = useStore();
    const act = useAct();
    const [day, setDay] = useState("");
    // After Plan, a suggested day, Clear the day or We talked, focus goes to the step's status line (the pressed button is gone).
    const [status, focusStatus] = useFocusAfter();
    const run = (action) => { focusStatus(); act(action); };
    const r = state.handoffRoles.find(h => h.roleId === roleId);
    const m = r?.meeting;
    const leadId = handoverLeadId(state, roleId);
    const incFirst = firstName(state, r?.incomingId) ?? "the next officer";
    const leadFirst = firstName(state, leadId) ?? "The president";
    const list = _jsx(ClubChecklist, { roleId: roleId });
    // Done, and after the handover, step 4 still shows the club checklist (still tickable): it is where the list lives.
    if (m?.presidentOn && m.incomingOn)
        return _jsxs(_Fragment, { children: [_jsxs("p", { className: "small", ref: status, tabIndex: -1, "data-testid": "meet-status", children: ["Talked on ", fmtShort(m.presidentOn), "; ", incFirst, " confirmed on ", fmtShort(m.incomingOn), "."] }), list] });
    if (r?.completed)
        return _jsxs(_Fragment, { children: [_jsx("p", { className: "small muted", children: "Done before the handover." }), list] });
    if (!isLead)
        return _jsxs(_Fragment, { children: [(m?.presidentOn || m?.on) && _jsx("p", { className: "small muted", children: m?.presidentOn ? `${leadFirst} marked it done; waiting for ${incFirst} to confirm.` : `Planned for ${fmtLong(m.on)}.` }), list] });
    if (m?.presidentOn)
        return _jsxs(_Fragment, { children: [_jsxs("p", { className: "small muted", ref: status, tabIndex: -1, "data-testid": "meet-status", children: ["You marked it done on ", fmtShort(m.presidentOn), ". Waiting for ", incFirst, " to confirm."] }), list] });
    const ids = [leadId, r?.incomingId].filter((id) => !!id);
    const suggested = ids.length === 2 ? Array.from({ length: 14 }, (_, i) => addDays(state.today, i))
        .map(date => ({ date, slot: commonMeetingSlots(state, ids, date, 30).slots[0] })).filter(x => !!x.slot).slice(0, 3) : [];
    return _jsxs("div", { className: "form-stack", children: [_jsx("p", { className: "small", ref: status, tabIndex: -1, "data-testid": "meet-status", children: m?.on ? _jsxs(_Fragment, { children: ["Planned for ", _jsx("b", { children: fmtLong(m.on) }), "."] }) : "No day planned yet." }), m?.on ? _jsx("div", { className: "action-row", children: _jsx("button", { type: "button", className: "btn small btn-quiet", onClick: () => run({ kind: "meetPlan", roleId, on: null }), children: "Clear the day" }) })
                : _jsxs(_Fragment, { children: [suggested.length > 0 && _jsxs("div", { className: "hand-days", role: "group", "aria-label": "Days you are both free", children: [_jsx("span", { className: "small muted", children: "Both free:" }), suggested.map(x => _jsxs("button", { type: "button", className: "btn small", onClick: () => run({ kind: "meetPlan", roleId, on: x.date }), children: [fmtLong(x.date), " \u00B7 ", x.slot.from] }, x.date))] }), _jsxs("form", { className: "hand-day-form", onSubmit: e => { e.preventDefault(); if (day >= state.today)
                                run({ kind: "meetPlan", roleId, on: day }); }, children: [_jsxs("label", { className: "field", children: [_jsx("span", { children: "Plan a day (optional)" }), _jsx("input", { type: "date", min: state.today, value: day, onChange: e => setDay(e.target.value) })] }), _jsx("button", { type: "submit", className: "btn small", disabled: !day || day < state.today, children: "Plan" })] })] }), list, _jsx("div", { className: "action-row", children: _jsx("button", { type: "button", className: "btn btn-primary", disabled: locked, "aria-describedby": locked ? "hand-meet-wait" : undefined, onClick: () => run({ kind: "meetDone", roleId }), children: "We talked" }) }), locked && _jsx("p", { className: "small muted", id: "hand-meet-wait", children: "Opens after the readings." })] });
}
/** How many of the moving tasks step 5 lists by name; the rest is a count. */
const SHOWN_TASKS = 5;
/** Step 5: what moves to the next officer, and "Confirm the handover", disabled with the blockers listed under it. */
function HandoverStepBody({ roleId, isLead }) {
    const { state } = useStore();
    const act = useAct();
    // After "Confirm the handover" the button is gone: focus goes to the line saying it is done.
    const [doneLine, focusDone] = useFocusAfter();
    const r = state.handoffRoles.find(h => h.roleId === roleId);
    const incFirst = firstName(state, r?.incomingId) ?? "the next officer";
    if (r?.completed)
        return _jsxs("p", { className: "small", ref: doneLine, tabIndex: -1, "data-testid": "handover-done", children: [r.incomingId ? `Handed over to ${fullName(state, r.incomingId)}` : "Left open", r.completedOn ? ` on ${fmtLong(r.completedOn)}` : "", "."] });
    const leadFirst = firstName(state, handoverLeadId(state, roleId)) ?? "The president";
    if (!isLead)
        return _jsxs("p", { className: "small muted", children: ["Waiting on ", leadFirst, "."] });
    const role = state.roles.find(x => x.id === roleId);
    const outFirst = firstName(state, r?.outgoingId ?? role.holderId) ?? "The outgoing officer";
    const moving = tasksThatMove(state, roleId);
    const blockers = handoverBlockers(state, roleId);
    const openItems = checklistOpen({ checklist: checklistItems(state, roleId) }).length;
    return _jsxs("div", { className: "form-stack", children: [_jsx("p", { className: "small", children: moving.length ? `${moving.length} open task${moving.length === 1 ? "" : "s"} move${moving.length === 1 ? "s" : ""} from ${outFirst} to ${incFirst}${moving.length > SHOWN_TASKS ? `, including:` : ":"}` : `${outFirst} has no open tasks to move.` }), moving.length > 0 && _jsx("ul", { className: "hand-tasks small", "data-testid": "tasks-that-move", children: moving.slice(0, SHOWN_TASKS).map(n => {
                    const event = state.events.find(e => e.id === n.eventId)?.name;
                    return _jsxs("li", { children: [_jsx(Link, { to: `/tasks?node=${encodeURIComponent(n.id)}`, children: n.title }), event && _jsxs("span", { className: "muted", children: [" \u00B7 ", event] })] }, n.id);
                }) }), moving.length > SHOWN_TASKS && _jsxs("p", { className: "small muted", "data-testid": "tasks-that-move-more", children: ["and ", moving.length - SHOWN_TASKS, " more"] }), openItems > 0 && _jsxs("p", { className: "small muted", "data-testid": "club-checklist-open", children: [openItems, " club item", openItems === 1 ? " is" : "s are", " not ticked yet."] }), _jsx("div", { className: "action-row", children: _jsx("button", { type: "button", className: "btn btn-primary", disabled: blockers.length > 0, "aria-describedby": blockers.length ? "hand-blockers" : undefined, onClick: () => { focusDone(); act({ kind: "complete", roleId }); }, children: "Confirm the handover" }) }), blockers.length > 0 && _jsx("ul", { className: "hand-blockers small", id: "hand-blockers", "data-testid": "handover-blockers", children: blockers.map(b => _jsx("li", { children: b }, b)) })] });
}
const DOSSIER_BLOCKS = [
    { key: "calendar", label: "Calendar" }, { key: "inFlight", label: "In flight" }, { key: "people", label: "People" }, { key: "lessons", label: "Lessons" },
];
/** "About this role": the role dossier from the club's own records, closed by default and out of the steps. */
function AboutRole({ roleId }) {
    const { state } = useStore();
    const rail = useRail();
    const [opened, setOpened] = useState(false);
    const role = state.roles.find(r => r.id === roleId);
    const openRow = (row) => row.contactId ? _jsx("button", { type: "button", className: "row-btn", onClick: () => rail.show({ kind: "partner", id: row.contactId }), children: withSourceNames(row.text) })
        : row.nodeId ? _jsx(Link, { to: `/tasks?node=${encodeURIComponent(row.nodeId)}`, children: withSourceNames(row.text) }) : _jsx("span", { children: withSourceNames(row.text) });
    // The dossier is worked out only once the disclosure opens, so a closed one costs nothing and adds no words.
    const d = opened ? roleDossier(state, roleId) : null;
    return _jsxs("details", { className: "hand-about", "data-testid": "role-dossier", onToggle: e => setOpened(e.currentTarget.open), children: [_jsx("summary", { children: "About this role" }), d && _jsxs("div", { className: "hand-about-body", children: [!!role?.formerNames?.length && _jsxs("p", { className: "small muted", "data-testid": "former-names", children: ["Formerly ", role.formerNames.map(n => `${n.name} (until ${fmtShort(n.until)})`).join(", ")] }), DOSSIER_BLOCKS.map(({ key, label }) => _jsxs("div", { "data-testid": `dossier-${key}`, children: [_jsxs("p", { className: "small", children: [_jsx("b", { children: label }), " ", _jsx("span", { className: "muted", children: d.blocks[key].length })] }), d.blocks[key].length ? _jsx("ul", { className: "small", children: d.blocks[key].slice(0, 6).map(row => _jsx("li", { children: openRow(row) }, row.id)) })
                                : _jsx("p", { className: "small muted", children: key === "lessons" ? "Nothing recorded yet." : key === "people" ? "No contacts owned by this role." : "None." }), d.blocks[key].length > 6 && _jsxs("p", { className: "small muted", children: ["and ", d.blocks[key].length - 6, " more"] })] }, key))] })] });
}
