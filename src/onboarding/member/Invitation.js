import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { dutiesOf } from "../../data/structure";
import { onboardingCopy } from "../copy";
import { useFlow } from "../engine/useFlow";
import { fill, inviteProblem } from "./invitation/choice";
import { MemberStrip } from "./invitation/MemberStrip";
import { previewPatch, previewProblem } from "./invitation/profile";
import { StepFooter } from "./invitation/StepFooter";
import { usePreview } from "./invitation/usePreview";
const c = onboardingCopy.member.invitation;
/**
 * Member screen 1 of 4: the landing page of an invitation, also for a shared link (/join?invite=… comes here). Who invited you, to be what,
 * and what you get; then the name and email, filled in from the officer's record, to confirm or edit (the You screen up to ob-5).
 * A preview: the officer shown is chosen in the Demo strip.
 */
export function Invitation() {
    const [params] = useSearchParams();
    const preview = usePreview(params.get("person"));
    const { state, person, role } = preview;
    const problem = inviteProblem(state.people, state.org.inviteCode, params.get("invite"), params.get("person"));
    if (problem || !person || !role)
        return _jsxs("section", { className: "ob-card ob-m-card", "data-testid": "invalid-invite", children: [_jsx("h1", { children: onboardingCopy.invalidInvite }), _jsx("p", { className: "muted", children: c.invalidTip }), _jsxs("div", { className: "ob-actions", children: [_jsx(Link, { className: "btn btn-primary", to: "/welcome/member/invitation", children: c.invalidRetry }), _jsx(Link, { className: "btn", to: "/", children: c.invalidHome })] })] });
    return _jsx(InvitationForm, { preview: preview, person: person }, person.id);
}
function InvitationForm({ preview, person }) {
    const flow = useFlow();
    const { state, role, boss, president, stored, save } = preview;
    const [name, setName] = useState(stored?.name ?? person.name);
    const [email, setEmail] = useState(stored?.email ?? person.email);
    const [error, setError] = useState("");
    const edit = (next) => {
        const n = next.name ?? name, e = next.email ?? email;
        setName(n);
        setEmail(e);
        setError("");
        save({ name: n, email: e === person.email ? undefined : e });
    };
    const [before, after = ""] = c.lead.split("{role}").map(part => fill(part, { president: president?.name ?? c.president }));
    return _jsxs("form", { noValidate: true, className: "ob-m-page", onSubmit: event => {
            event.preventDefault();
            const problem = previewProblem(state.people, person, previewPatch(person, stored, { name, email }));
            if (problem) {
                setError(problem);
                return;
            }
            save({ name: name.trim(), email: email.trim() === person.email ? undefined : email.trim() });
            flow?.next();
        }, children: [_jsxs("section", { className: "ob-card ob-m-card", children: [_jsx(MemberStrip, { preview: preview }), _jsx("h1", { children: state.org.name }), _jsxs("p", { className: "ob-lead", "data-testid": "invite-line", children: [before, _jsx("b", { children: role?.displayName }), after] }), role && _jsxs("section", { className: "ob-m-role", "aria-label": "Your role", "data-testid": "role-card", children: [_jsx("p", { className: "ob-m-role-name", children: role.displayName }), boss && _jsx("p", { className: "muted", children: fill(c.boss, { boss: boss.displayName }) }), _jsx("p", { className: "ob-m-duties", children: dutiesOf(role) })] }), _jsx("ul", { className: "ob-m-gets", children: c.gets.map(line => _jsx("li", { children: line }, line)) }), _jsxs("div", { className: "ob-m-fields", children: [_jsxs("label", { className: "field", children: [c.name, _jsx("input", { value: name, maxLength: 80, autoComplete: "off", "aria-invalid": Boolean(error) || undefined, "aria-describedby": error ? "ob-m-you-error" : undefined, onChange: e => edit({ name: e.target.value }) })] }), _jsxs("label", { className: "field", children: [c.email, _jsx("input", { type: "email", value: email, autoComplete: "off", "aria-invalid": Boolean(error) || undefined, "aria-describedby": error ? "ob-m-you-error" : undefined, onChange: e => edit({ email: e.target.value }) })] })] }), error && _jsx("p", { id: "ob-m-you-error", role: "alert", className: "ob-m-error", children: error }), _jsx("p", { className: "muted", children: c.trust })] }), _jsx(StepFooter, { label: c.cta })] });
}
