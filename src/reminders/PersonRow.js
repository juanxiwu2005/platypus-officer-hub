import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useStore } from "../data/store";
import { firstName } from "./centre";
import { prepareReminderDigest, recordReminderDigests } from "./digest";
import { Mail, digestVia, usePreparedDigest } from "./DigestMail";
import { ReasonChip } from "./ReasonChip";
import { Icons } from "../components/icons";
import { loadedDraftModule, useRowDraft } from "./draftLoader";
// The compose box loads when a row first opens, so it adds nothing to the startup bundle.
const DraftEditor = lazy(() => import("./DraftEditor"));
/**
 * One person's row: their tasks, a disclosure with the full email, and the mode's one action. Nothing is really sent.
 * Button rule: the summary card's action (Send all, or Choose how reminders go out) is the screen's one filled button, so
 * row actions are outlined. Only "I review, then I send" has no summary action; there Open in Gmail stays filled.
 * Row actions are disabled while Send all runs.
 *
 * Step 0 (2026-11-27): the name is an h3 holding the disclosure button. A recorded email is announced once through the page's
 * one polite status line (`onSent`), not on the row, so no stale "Sent to …" stays beside "Sent". Row errors stay on the row.
 * `reveal` (a counter) opens the row, scrolls it into view and focuses its toggle (History → Follow up).
 *
 * R-S0 (2026-11-27): in the review modes (and with no mode chosen) the open email is an editable draft (DraftEditor);
 * "Send automatically" and recorded emails keep the read-only preview.
 */
export function PersonRow({ p, mode, forecast, sendingAll, reveal = 0, onAction, onSent, standalone = false }) {
    const { state, getState, tryDispatch, persistenceFailed } = useStore();
    const [open, setOpen] = useState(standalone);
    const [busy, setBusy] = useState(false);
    const [note, setNote] = useState("");
    const toggle = useRef(null);
    // With no mode chosen yet, a lead sends the email themselves.
    const via = digestVia(mode);
    const editable = mode !== "auto_email";
    const { prepared, problem, retry } = usePreparedDigest(open ? p.group : null, p.recipientId, via);
    useEffect(() => {
        if (!reveal || !(p.group || p.sent))
            return;
        setOpen(true);
        // After this render and after the rail returned focus to its own trigger (closeDetail does that on a timer).
        const t = setTimeout(() => { toggle.current?.scrollIntoView?.({ block: "center" }); toggle.current?.focus(); }, 0);
        return () => clearTimeout(t);
    }, [reveal]);
    // "held": no email today, only tasks that wait for this person's next email.
    const status = p.group ? "next" : p.sent ? "sent" : "held";
    const today = state.today;
    const { drafts, draft } = useRowDraft(editable && open && !!p.group, editable ? p.group?.id : null, p.recipientId, today);
    // A freshly prepared email makes (or updates) this person's draft; the draft outlives the row being collapsed.
    useEffect(() => {
        if (!editable || !prepared || !drafts)
            return;
        drafts.openDraft(drafts.draftBase(prepared), drafts.draftTitleOf(getState()));
    }, [editable, prepared, drafts, getState]);
    const blocker = drafts && draft && p.group ? drafts.draftBlocker(draft, { nodeIds: p.group.candidates.map(c => c.nodeId), day: today }) : null;
    const first = firstName(p.name);
    const region = `dg-email-${p.recipientId.replace(/[^\w-]/g, "_")}`;
    /** One recordReminderDigests action for this person's email (the same path as Send all, for one group). */
    const record = async (how, clicks) => {
        if (busy || sendingAll || persistenceFailed || !p.group || clicks > 1)
            return;
        setBusy(true);
        setNote("");
        onAction?.();
        try {
            const ready = prepared ?? await prepareReminderDigest({ getState, tryDispatch }, p.group.id, window.location.origin, how);
            if ("error" in ready) {
                setNote(ready.error);
                return;
            }
            if (how !== "manual" && !ready.digest.intendedEmail) {
                setNote("Add a valid email address for this person before sending.");
                return;
            }
            // The person's current draft, checked against the email just prepared (the same stale rule as an open row, also for a
            // collapsed row); one that cannot go out stops here and says why. I sent this records only the text Gmail was given.
            const loadedDrafts = editable ? loadedDraftModule() : null;
            const resolved = loadedDrafts?.resolveDraft(ready, loadedDrafts.draftTitleOf(getState()), { gmail: how === "manual" });
            if (resolved?.blocker) {
                setNote(resolved.blocker);
                return;
            }
            const edit = resolved?.edit;
            const result = recordReminderDigests({ getState, tryDispatch }, [ready], how, edit ? { [ready.groupId]: edit } : undefined);
            if (!result.recordedGroupIds.includes(ready.groupId)) {
                setNote(result.error ?? "This email changed. Review the new version, then try again.");
                retry();
                return;
            }
            loadedDrafts?.dropDrafts([ready.groupId]);
            onSent?.(`Sent to ${first}.`);
            toggle.current?.focus();
        }
        catch {
            setNote("This email was not sent. Please try again.");
        }
        finally {
            setBusy(false);
        }
    };
    const shown = open ? [note, problem].filter(Boolean).join(" ") : note || (blocker ?? "");
    const editing = editable && !!prepared && !!drafts && draft?.base.groupId === prepared.groupId ? draft : null;
    const preparing = !problem && !persistenceFailed && _jsx("p", { className: "small muted", role: "status", children: "Preparing the email\u2026" });
    // "I review, then I send" (and no mode yet): Open in Gmail with the draft, then I sent this. Drawn by the editor.
    const gmail = via === "manual" ? { primary: mode === "review_then_self", blocked: !!blocker, sentDisabled: busy || sendingAll || persistenceFailed,
        onSent: (clicks) => record("manual", clicks) } : undefined;
    return _jsxs("li", { className: `dg-person${standalone ? " dg-person-standalone" : ""}`, "data-testid": "rq-person", "data-recipient": p.recipientId, "data-state": status, "data-open": open || undefined, children: [_jsxs("div", { className: "dg-person-head", children: [_jsx("h3", { className: "dg-person-h", children: status === "held" || standalone
                            ? _jsxs("span", { className: "dg-person-toggle dg-person-static", children: [_jsx("span", { className: "avatar dg-av", "aria-hidden": "true", children: p.initials }), _jsx("span", { className: "dg-name", children: p.name })] })
                            : _jsxs("button", { ref: toggle, type: "button", className: "dg-person-toggle", "aria-expanded": open, "aria-controls": region, "data-testid": "rq-person-toggle", onClick: () => setOpen(o => !o), children: [_jsx("span", { className: "avatar dg-av", "aria-hidden": "true", children: p.initials }), _jsxs("span", { className: "dg-name", children: [_jsx("span", { className: "sr-only", children: "Email to" }), " ", p.name] }), _jsx("span", { className: "dg-caret", "aria-hidden": "true" })] }) }), p.held > 0 && _jsxs("span", { className: "dg-state", "data-testid": "rq-person-held", children: ["+", p.held, " in the next email"] }), status === "sent" ? _jsxs("span", { className: "dg-state sent", children: [Icons.check, "Sent"] })
                        : status === "next" && mode === "review_then_auto" ? _jsx("button", { type: "button", className: "btn small", "data-testid": "rq-person-send", "aria-label": `Send to ${first}`, disabled: busy || sendingAll || persistenceFailed || !!blocker, onClick: event => record("platypus", event.detail), children: busy ? "Sending…" : "Send" })
                            : null] }), _jsx("ul", { className: "dg-tasks", children: p.tasks.map(t => _jsxs("li", { className: "dg-task", "data-testid": "rq-person-task", "data-node": t.nodeId, children: [_jsxs("span", { className: "dg-task-title", children: [t.title, t.risk && forecast.nodes[t.nodeId] && _jsxs(_Fragment, { children: [" ", _jsxs("span", { className: "dg-risk", "data-testid": "rq-at-risk", children: [_jsx("span", { "aria-hidden": "true", children: "\u00B7 " }), "At risk"] })] })] }), t.chip && _jsx(ReasonChip, { label: t.chip })] }, t.id)) }), _jsx("div", { id: region, className: "dg-inline", "data-testid": "rq-person-email", hidden: !open, children: open && (p.group ? editable
                    ? editing ? _jsx(Suspense, { fallback: preparing, children: _jsx(DraftEditor, { draft: editing, name: p.name, gmail: gmail }) }) : preparing
                    : _jsx(_Fragment, { children: prepared ? _jsx(Mail, { label: `Email to ${p.name}`, to: prepared.digest.intendedEmail, subject: prepared.digest.subject, body: prepared.digest.body }) : preparing }) : p.sent && _jsx(Mail, { label: `Email to ${p.name}`, to: p.sent.intendedEmail, subject: p.sent.subject, body: p.sent.body })) }), _jsx("p", { className: "small dg-row-note", role: shown ? "alert" : undefined, children: shown })] });
}
