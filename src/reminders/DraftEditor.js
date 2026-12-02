import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useId, useLayoutEffect, useRef } from "react";
import { composeUrl } from "../lib/nudges";
import { changeDraft, draftEmail, draftProblemsOf, isEdited, putBack, redoDraft, restoreOriginal, typeInto, undoDraft } from "./draft";
import "./draft-editor.css";
export default function DraftEditor({ draft, name, gmail }) {
    const id = useId();
    const subjectRef = useRef(null);
    const bodyRef = useRef(null);
    /** Set by a toolbar button or shortcut, so the caret goes where that change happened. */
    const pending = useRef(null);
    const groupId = draft.base.groupId;
    const problems = draftProblemsOf(draft);
    const links = problems.filter(p => p.code === "missing_link" || p.code === "stray_link");
    const missing = problems.filter(p => p.code === "missing_link");
    const limits = problems.filter(p => p.code !== "missing_link" && p.code !== "stray_link");
    const edited = isEdited(draft);
    const apply = (change, focus = false) => { pending.current = { focus }; changeDraft(groupId, change); };
    useLayoutEffect(() => {
        const want = pending.current;
        pending.current = null;
        if (!want || !draft.caret)
            return;
        const field = draft.caret.field === "subject" ? subjectRef.current : bodyRef.current;
        if (!field)
            return;
        if (want.focus)
            field.focus();
        if (document.activeElement === field)
            field.setSelectionRange(draft.caret.start, draft.caret.end);
    }, [draft]);
    // The body grows with its text (no scrolling box inside the page); nothing animates its height.
    const grow = () => {
        const field = bodyRef.current;
        if (!field)
            return;
        field.style.height = "auto";
        field.style.height = `${field.scrollHeight + field.offsetHeight - field.clientHeight}px`;
    };
    useLayoutEffect(grow, [draft.body]);
    // The box is on screen with its note ("tasks changed" or "replaced"): the change has been seen, so sending may go on.
    useEffect(() => { if (draft.needsReview)
        changeDraft(groupId, d => d.needsReview ? { ...d, needsReview: false } : d); }, [draft.needsReview, groupId]);
    useEffect(() => { window.addEventListener("resize", grow); return () => window.removeEventListener("resize", grow); }, []);
    const keys = (event) => {
        if (!(event.ctrlKey || event.metaKey) || event.altKey)
            return;
        const key = event.key.toLowerCase();
        const redo = (key === "z" && event.shiftKey) || (key === "y" && !event.shiftKey);
        if (key !== "z" && !redo)
            return;
        event.preventDefault();
        apply(redo ? redoDraft : undoDraft, true);
    };
    const press = (enabled, change) => () => { if (enabled)
        apply(change); };
    const problemsId = `${id}-problems`;
    return _jsxs("section", { className: "dg-draft", "aria-label": `Email to ${name}`, "data-testid": "rq-draft", "data-edited": edited || undefined, children: [_jsxs("p", { className: "dg-draft-row", children: [_jsx("span", { className: "dg-draft-label", children: "To" }), " ", _jsx("span", { className: "dg-draft-to", "data-testid": "rq-draft-to", children: draft.base.intendedEmail ?? "no valid email address" })] }), _jsxs("div", { className: "dg-draft-row", children: [_jsx("label", { className: "dg-draft-label", htmlFor: `${id}-subject`, children: "Subject" }), _jsx("input", { ref: subjectRef, id: `${id}-subject`, className: "dg-draft-subject", "data-testid": "rq-draft-subject", type: "text", autoComplete: "off", spellCheck: true, value: draft.subject, "aria-describedby": problemsId, "aria-invalid": limits.some(p => p.code.startsWith("subject")) || undefined, onKeyDown: keys, onChange: event => { const value = event.target.value.replace(/[\r\n]+/g, " "); changeDraft(groupId, d => typeInto(d, "subject", value, Date.now())); } })] }), _jsx("label", { className: "sr-only", htmlFor: `${id}-body`, children: "Message" }), _jsx("textarea", { ref: bodyRef, id: `${id}-body`, className: "dg-draft-body", "data-testid": "rq-draft-body", rows: 8, spellCheck: true, value: draft.body, "aria-describedby": problemsId, "aria-invalid": problems.some(p => !p.code.startsWith("subject")) || undefined, onKeyDown: keys, onChange: event => { const value = event.target.value; changeDraft(groupId, d => typeInto(d, "body", value, Date.now())); } }), _jsxs("div", { className: "dg-draft-problems", id: problemsId, "aria-live": "polite", "data-testid": "rq-draft-problems", children: [draft.notice === "changed" && _jsxs("p", { className: "dg-draft-notice", "data-testid": "rq-draft-changed", children: ["This email's tasks changed. Review it before sending.", " ", _jsx("button", { type: "button", className: "btn small", "data-testid": "rq-draft-use-new", onClick: () => apply(restoreOriginal), children: "Use new email" })] }), draft.notice === "replaced" && _jsx("p", { className: "dg-draft-notice", "data-testid": "rq-draft-replaced", children: "This email's tasks changed, so your edit was replaced." }), links.length > 0 && _jsxs("div", { className: "dg-draft-missing", "data-testid": "rq-draft-missing", children: [_jsx("ul", { children: links.map(p => _jsx("li", { children: p.message }, p.message)) }), _jsx("button", { type: "button", className: "btn small", "data-testid": "rq-draft-putback", onClick: () => apply(putBack), children: "Put back links" })] }), limits.length > 0 && _jsx("ul", { className: "dg-draft-limits", "data-testid": "rq-draft-limits", children: limits.map(p => _jsx("li", { children: p.message }, p.code)) }), missing.length > 0 && _jsx("p", { className: "sr-only", children: "Sending waits until every task link is back." })] }), _jsxs("div", { className: "dg-draft-bar", role: "group", "aria-label": "Edit email", children: [_jsx("button", { type: "button", className: "btn btn-quiet small", "data-testid": "rq-draft-undo", "aria-keyshortcuts": "Control+Z Meta+Z", "aria-disabled": !draft.undo.length, onClick: press(draft.undo.length > 0, undoDraft), children: "Undo" }), _jsx("button", { type: "button", className: "btn btn-quiet small", "data-testid": "rq-draft-redo", "aria-keyshortcuts": "Control+Shift+Z Meta+Shift+Z Control+Y", "aria-disabled": !draft.redo.length, onClick: press(draft.redo.length > 0, redoDraft), children: "Redo" }), _jsx("button", { type: "button", className: "btn btn-quiet small", "data-testid": "rq-draft-restore", "aria-disabled": !edited, onClick: press(edited, restoreOriginal), children: "Restore original" }), gmail && _jsxs("span", { className: "dg-draft-actions", children: [gmail.blocked ? _jsx("button", { type: "button", className: gmailClass(gmail), "data-testid": "rq-person-gmail", "aria-disabled": "true", "aria-describedby": problemsId, children: "Open in Gmail" })
                                : _jsx("a", { className: gmailClass(gmail), "data-testid": "rq-person-gmail", target: "_blank", rel: "noreferrer", href: composeUrl("email", draftEmail(draft).body, draft.subject, draft.base.intendedEmail ?? undefined), onClick: () => changeDraft(groupId, d => d.gmailOpened ? d : { ...d, gmailOpened: true }), children: "Open in Gmail" }), draft.gmailOpened && _jsx("button", { type: "button", className: "btn small", "data-testid": "rq-person-sent-self", disabled: gmail.sentDisabled || gmail.blocked, onClick: event => gmail.onSent(event.detail), children: "I sent this" })] })] })] });
}
/** Outlined, except in "I review, then I send", where Open in Gmail is the screen's one filled button. */
const gmailClass = (gmail) => gmail.primary ? "btn btn-primary small" : "btn small";
