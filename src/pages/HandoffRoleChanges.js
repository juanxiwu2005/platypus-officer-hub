import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useState } from "react";
import { useStore, useViewer } from "../data/store";
import { fmtShort } from "../lib/dates";
import { roleDossier, roleTasks, ROLE_START_PROMPTS } from "../lib/roleDossier";
/** Handoff stage 6 screens: change a role (move work, close it), the starter questions of a new role, and the list of closed roles. Presidents and vice presidents only, except the list. */
const useChange = () => { const { dispatch } = useStore(); return (change) => dispatch({ type: "roleChange", change }); };
/** Move some of a role's open work to another role, or close the role. Closing keeps its history (D-6a): it only leaves the role lists. */
export function RoleChanges({ roleId }) {
    const { state } = useStore();
    const { canNudge } = useViewer();
    const change = useChange();
    const role = state.roles.find(r => r.id === roleId);
    const others = state.roles.filter(r => r.id !== roleId);
    const [to, setTo] = useState(others[0]?.id ?? ""), [into, setInto] = useState(others.find(r => r.fn === "president")?.id ?? others[0]?.id ?? "");
    const [tasks, setTasks] = useState([]), [contacts, setContacts] = useState([]);
    if (!canNudge || !role || !others.length)
        return null;
    const openTasks = roleTasks(state, role, role.holderId).filter(n => n.status !== "done");
    const myContacts = state.contacts.filter(c => c.ownerRoleId === roleId);
    const toggle = (list, set, id) => set(list.includes(id) ? list.filter(x => x !== id) : [...list, id]);
    return _jsxs("details", { className: "step-card", "data-testid": "role-changes", children: [_jsx("summary", { children: _jsx("b", { children: "Change this role" }) }), _jsx("p", { className: "small", children: _jsx("b", { children: "Move work to another role" }) }), _jsxs("label", { className: "field", children: [_jsx("span", { className: "small", children: "Move to" }), _jsx("select", { value: to, onChange: e => setTo(e.target.value), children: others.map(r => _jsx("option", { value: r.id, children: r.displayName }, r.id)) })] }), openTasks.length + myContacts.length === 0 ? _jsx("p", { className: "small muted", children: "This role has no open tasks or contacts." }) : _jsxs(_Fragment, { children: [openTasks.slice(0, 12).map(n => _jsxs("label", { className: "check-label", children: [_jsx("input", { type: "checkbox", checked: tasks.includes(n.id), onChange: () => toggle(tasks, setTasks, n.id) }), _jsx("span", { className: "small", children: n.title })] }, n.id)), myContacts.map(c => _jsxs("label", { className: "check-label", children: [_jsx("input", { type: "checkbox", checked: contacts.includes(c.id), onChange: () => toggle(contacts, setContacts, c.id) }), _jsxs("span", { className: "small", children: ["Contact: ", c.name] })] }, c.id)), _jsx("p", { className: "small muted", children: "Tasks wait to be claimed." }), _jsx("button", { type: "button", className: "btn small", disabled: !to || (!tasks.length && !contacts.length), onClick: () => { change({ kind: "moveWork", fromRoleId: roleId, toRoleId: to, taskIds: tasks, contactIds: contacts }); setTasks([]); setContacts([]); }, children: "Move selected" })] }), _jsx("p", { className: "small", children: _jsx("b", { children: "Close this role" }) }), _jsx("p", { className: "small muted", children: "History stays; everything else moves to the role you choose." }), role.holderId && _jsx("p", { className: "small warn-text", children: "Someone still holds this role. Hand it over to \u201CNobody yet\u201D first." }), role.fn === "president" && _jsx("p", { className: "small warn-text", children: "The president role cannot be closed." }), _jsxs("label", { className: "field", children: [_jsx("span", { className: "small", children: "Move everything else to" }), _jsx("select", { value: into, onChange: e => setInto(e.target.value), children: others.map(r => _jsx("option", { value: r.id, children: r.displayName }, r.id)) })] }), _jsx("button", { type: "button", className: "btn small", disabled: !!role.holderId || role.fn === "president" || !into, onClick: () => change({ kind: "closeRole", roleId, intoRoleId: into }), children: "Close role, keep its history" })] });
}
/** For a role with no history yet: the president's three answers, so there is something to hand over. */
export function StarterQuestions({ roleId }) {
    const { state } = useStore();
    const { canNudge } = useViewer();
    const change = useChange();
    const role = state.roles.find(r => r.id === roleId);
    const [draft, setDraft] = useState(() => ROLE_START_PROMPTS.map((_, i) => role?.startNotes?.[i] ?? ""));
    if (!canNudge || !role)
        return null;
    return _jsxs("div", { "data-testid": "starter-questions", children: [_jsx("p", { className: "small", children: _jsx("b", { children: "A new role: three questions" }) }), ROLE_START_PROMPTS.map((q, i) => _jsxs("label", { className: "field", children: [_jsx("span", { className: "small", children: q }), _jsx("textarea", { rows: 2, maxLength: 300, value: draft[i], onChange: e => setDraft(draft.map((x, j) => j === i ? e.target.value : x)), onBlur: () => { if (draft[i].trim() !== (role.startNotes?.[i] ?? ""))
                            change({ kind: "startNote", roleId, index: i, answer: draft[i] }); } })] }, q))] });
}
/**
 * Settings → Roles & teams, under the selected role in the inspector (Juanxi, 2026-11-29): change the role, and for a role
 * with no history yet, its starter questions. Both stay folded so the inspector stays short. Presidents and vice presidents only.
 */
export function RoleTools({ roleId }) {
    const { state } = useStore();
    const { canNudge } = useViewer();
    if (!canNudge || !state.roles.some(r => r.id === roleId))
        return null;
    const d = roleDossier(state, roleId);
    const fresh = !d.blocks.inFlight.length && !d.blocks.people.length;
    return _jsxs(_Fragment, { children: [fresh && _jsxs("details", { className: "step-card", "data-testid": "role-starter", children: [_jsx("summary", { children: _jsx("b", { children: "Starter questions" }) }), _jsx(StarterQuestions, { roleId: roleId })] }), _jsx(RoleChanges, { roleId: roleId }, roleId)] });
}
/** Closed roles, with when and where their work went. They stay in the club's history. */
export function ClosedRoles() {
    const { state } = useStore();
    if (!state.archivedRoles.length)
        return null;
    const name = (id) => state.roles.find(r => r.id === id)?.displayName ?? state.archivedRoles.find(r => r.id === id)?.displayName ?? "another role";
    return _jsxs("section", { "data-testid": "closed-roles", "aria-label": "Closed roles", children: [_jsx("h3", { className: "small", children: "Closed roles" }), _jsx("ul", { className: "small", children: state.archivedRoles.map(r => _jsxs("li", { children: [r.displayName, " \u00B7 closed ", fmtShort(r.archivedOn), " \u00B7 work moved to ", name(r.closedInto), r.formerNames?.length ? ` · formerly ${r.formerNames.map(f => f.name).join(", ")}` : ""] }, r.id)) })] });
}
