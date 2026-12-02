import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { cheerMail } from "../../lib/cheerMail";
import { fullName, joinNames } from "./shared";
/**
 * The email a cheer's recipients got (R1.1, docs/feedback-fix/CHEERS_R1_CONTRACT.md §8.8). Every cheer is emailed by Platypus;
 * the demo sends nothing, records `email: true`, and lets the sender and the recipients read the text here. People the sender
 * let know do not see it: it was addressed to the recipients. Cheers saved before R1.1 without an email show no link.
 */
export const canSeeEmail = (c, viewerId) => c.email === true && (c.fromId === viewerId || c.toIds.includes(viewerId));
/** The small "Email" control: shows or hides the email text. Its log name is fixed, like every Cheers control. */
export function EmailToggle({ open, onToggle, controls }) {
    return _jsx("button", { type: "button", className: "ch-link", "aria-expanded": open, "aria-controls": controls, "data-testid": "cheer-email-toggle", "data-log-name": "cheer-email", onClick: onToggle, children: "Email" });
}
/** The text itself: the viewer's own email when they received it, else the first recipient's (each got it with their own name). */
export function EmailText({ s, c, viewerId, id }) {
    const to = c.toIds.includes(viewerId) ? viewerId : c.toIds[0];
    const mail = cheerMail(s, c, to, window.location.href);
    const others = c.toIds.includes(viewerId) ? [] : c.toIds;
    return _jsxs("div", { className: "ch-email", id: id, "data-testid": "cheer-email-text", children: [_jsxs("p", { className: "ch-email-meta", children: ["From Platypus to ", c.toIds.includes(viewerId) ? "you" : joinNames(others.map(x => fullName(s, x)))] }), _jsx("p", { className: "ch-email-subj", children: mail.subject }), _jsx("p", { className: "ch-email-body", children: mail.body })] });
}
