import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { dutiesOf } from "../data/structure";
/** What a member's role is, in the club's own words: who it reports to and its duties. Everyone sees the same text the president set. */
export function RoleCard({ state, personId }) {
    const person = state.people.find(p => p.id === personId);
    const role = state.roles.find(r => r.id === person?.roleId);
    if (!role)
        return null;
    const boss = state.roles.find(r => r.id === role.reportsToId);
    return _jsxs("section", { className: "role-card", "data-testid": "role-card", "aria-label": "Your role", children: [_jsxs("p", { children: [_jsx("b", { children: role.displayName }), boss ? ` · reports to ${boss.displayName}` : ""] }), _jsx("p", { className: "small muted", children: dutiesOf(role) })] });
}
