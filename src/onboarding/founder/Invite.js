import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useRef, useState } from "react";
import { useStore } from "../../data/store";
import { presidentRole } from "../../data/structure";
import { onboardingCopy } from "../copy";
import { inviteUrl } from "./invite/links";
import { SetupScreen } from "./setup/Screen";
const c = onboardingCopy.founder.invite;
/** The written invitation for a club: the email (with its subject line) or the short group-chat line, both with the club's own link. */
export function inviteText(kind, club, link, president) {
    return (kind === "email" ? c.emailBody : c.chatBody).replaceAll("{club}", club).replaceAll("{link}", link).replaceAll("{name}", president);
}
/**
 * Founder screen 6 (ob-7): the invitation, as one message the president copies and sends from their own email or group chat. Nothing is
 * sent from here and nothing about the officers is listed: in a club made a minute ago nobody has been invited yet. The text can be edited
 * before copying (Reset text brings the original back). The club already exists, so there is no Back.
 */
export function Invite() {
    const { state } = useStore();
    const area = useRef(null);
    const [kind, setKind] = useState("email");
    const [edited, setEdited] = useState({});
    const [copied, setCopied] = useState(null);
    const link = inviteUrl(state.org.inviteCode, window.location.origin, window.location.pathname);
    const president = state.people.find(p => p.id === presidentRole(state.roles)?.holderId)?.name ?? "";
    const text = edited[kind] ?? inviteText(kind, state.org.name, link, president);
    const copy = async (what) => {
        try {
            await navigator.clipboard.writeText(what === "message" ? text : link);
            setCopied({ what, ok: true });
        }
        catch {
            setCopied({ what, ok: false });
            area.current?.focus();
            area.current?.select();
        }
    };
    return _jsx(SetupScreen, { id: "ob-invite", title: c.title, back: false, children: _jsxs("div", { className: "ob7-invite", children: [_jsxs("div", { className: "ob7-row is-spread", children: [_jsxs("div", { className: "seg", role: "group", "aria-label": c.style, children: [_jsx("button", { type: "button", "aria-pressed": kind === "email", onClick: () => { setKind("email"); setCopied(null); }, children: c.email }), _jsx("button", { type: "button", "aria-pressed": kind === "chat", onClick: () => { setKind("chat"); setCopied(null); }, children: c.chat })] }), edited[kind] !== undefined && _jsx("button", { type: "button", className: "btn btn-quiet small", onClick: () => setEdited(e => { const { [kind]: _gone, ...rest } = e; void _gone; return rest; }), children: c.reset })] }), _jsx("div", { className: `ob7-message${copied?.ok ? " is-copied" : ""}`, children: _jsx("textarea", { ref: area, "aria-label": c.text, rows: kind === "email" ? 12 : 4, value: text, onChange: e => { setEdited(x => ({ ...x, [kind]: e.target.value })); setCopied(null); } }) }), _jsxs("div", { className: "ob7-row is-end", children: [_jsx("p", { role: "status", className: "small muted ob7-status", children: copied && !copied.ok ? c.copyFailed : "" }), _jsx("button", { type: "button", className: "btn", onClick: () => void copy("link"), children: copied?.what === "link" && copied.ok ? `✓ ${c.copied}` : c.copyLink }), _jsx("button", { type: "button", className: "btn btn-primary", onClick: () => void copy("message"), children: copied?.what === "message" && copied.ok ? `✓ ${c.copied}` : c.copyMessage })] })] }) });
}
