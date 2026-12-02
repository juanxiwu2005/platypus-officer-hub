import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useRef, useState } from "react";
import { STORAGE_KEY, useStore } from "../data/store";
import { canLead } from "../data/permissions";
import { composeUrl, nudgeBlocked } from "../lib/nudges";
import { emitUi } from "../lib/uiLog";
import { buildReminderFacts, buildReminderInput, reminderPeople, reminderSenderName } from "./facts";
import { planReminders } from "./engine";
import { remindersEnabled } from "./adapter";
import { makeTaskAccessGrant, taskAccessToken, taskAccessUrl, usableTaskAccessGrant } from "./taskAccess";
import { buildReminderMail } from "./mail";
import "./reminder-composer.css";
const CHANNEL_LABEL = { email: "Gmail", whatsapp: "WhatsApp", sms: "Text message" };
const BLOCKED = {
    no_owner: "Assign an owner before preparing this reminder.",
    unavailable_recipient: "Choose an available person with a valid contact address.",
    unresolved_waiting: "Choose who this task is waiting on before preparing a follow-up.",
    task_limit: "This task has reached its reminder limit for this person.",
    weekly_limit: "This person has reached the weekly reminder limit.",
    weekly_reserved: "The remaining weekly slots are reserved for due and overdue reminders.",
    daily_limit: "This person has reached today's two-reminder limit.",
    daily_reserved: "Today's remaining slot is reserved for a due or overdue reminder.",
    already_sent_today: "A reminder for this task was already recorded today.",
    paused: "This task needs support. Review the current update before another reminder.",
    legacy_history: "Review this task's earlier reminders before sending another.",
};
const sameMessage = (saved, attempted) => !!saved && !!attempted
    && saved.accessId === attempted.accessId && saved.text === attempted.text && saved.channel === attempted.channel
    && saved.preparedOn === attempted.preparedOn && saved.recipientId === attempted.recipientId;
const alreadySaved = (state, token) => {
    try {
        return !!usableTaskAccessGrant(state, token) && localStorage.getItem(STORAGE_KEY) === JSON.stringify(state);
    }
    catch {
        return false;
    }
};
/** Short mail and one reusable entry. No request to an AI service is made while preparing or recording it. */
export default function ReminderComposer({ nodeId, onClose }) {
    const { state, tryDispatch, getState, persistenceFailed } = useStore();
    const node = state.nodes.find(n => n.id === nodeId);
    const facts = buildReminderFacts(state, nodeId);
    const [channel, setChannel] = useState("email");
    const [grant, setGrant] = useState(null);
    const [linkError, setLinkError] = useState("");
    const [openedText, setOpenedText] = useState(null);
    const [attempted, setAttempted] = useState(null);
    const [recordedEntry, setRecordedEntry] = useState(null);
    const heading = useRef(null);
    const enabled = remindersEnabled(state);
    const needsUpgrade = state.reminderRuntime === undefined || (enabled && state.reminderRuntime.version !== 2);
    const recordedDelivery = enabled && recordedEntry?.kind === "delivery"
        ? state.reminderRuntime.deliveries.find(d => d.id === recordedEntry.id && sameMessage(d.message, attempted)) : undefined;
    const recordedNudge = recordedEntry?.kind === "nudge"
        ? state.nudges.find(n => n.id === recordedEntry.id && sameMessage(n.message, attempted)) : undefined;
    const recorded = !!recordedDelivery || !!recordedNudge;
    const queue = enabled ? planReminders(buildReminderInput(state, state.reminderRuntime)) : null;
    const candidate = queue?.ready.find(c => c.nodeId === nodeId);
    const requestId = candidate?.waitingRequestId ?? (recorded ? recordedDelivery?.waitingRequestId : undefined);
    const request = requestId ? state.reminderRuntime.waitingRequests.find(w => w.id === requestId) : null;
    const recipient = reminderPeople(state).find(p => p.id === (recorded ? attempted?.recipientId : candidate?.recipientId ?? node?.ownerId));
    const platypusSends = state.org.settings.reminderMode === "review_then_auto" || state.org.settings.reminderMode === "auto_email";
    const fixedEmail = platypusSends || !!requestId;
    const allowed = canLead(state);
    const recordedByPerson = recordedDelivery ? recordedDelivery.via === "manual" : recordedNudge?.via !== "platypus";
    const blocked = !allowed ? "Only the president or vice president can prepare reminders."
        : !node || !facts ? "This task is unavailable."
            : persistenceFailed ? "This browser could not save your changes. Restore saving before preparing a reminder."
                : !recipient?.active ? "Choose an available task owner before preparing a reminder."
                    // Loads upgrade the plan themselves (S2); a legacy plan remains only in data held back for download, which nothing can fix here.
                    : needsUpgrade ? "Reminder plan unavailable."
                        : state.reminderRuntime !== undefined && !enabled ? "Review the saved reminder plan before preparing another message."
                            : enabled && !candidate ? queue?.blocked.find(b => b.nodeId === nodeId) ? BLOCKED[queue.blocked.find(b => b.nodeId === nodeId).reason] : node.status === "done" ? "This task is complete. No reminder is needed." : "No reminder is due yet for this task."
                                : !enabled ? nudgeBlocked(state, node) : null;
    const token = grant ? taskAccessToken(grant) : "";
    const usable = !!grant && usableTaskAccessGrant(state, token)?.id === grant.id;
    const draft = facts && recipient && grant ? buildReminderMail({ today: state.today, facts, recipient,
        taskUrl: taskAccessUrl(window.location.origin, grant, facts.eventId), candidate, request,
        requesterName: state.people.find(p => p.id === facts.ownerId)?.name, senderName: reminderSenderName(state, platypusSends ? "platypus" : "manual"),
    }) : null;
    const mail = recorded ? attempted : draft;
    const emailProblem = fixedEmail && mail && !mail.intendedEmail ? "Add a valid email address for this person before sending." : null;
    const ready = !recorded && !blocked && !emailProblem && !!mail?.checked && usable;
    useEffect(() => { heading.current?.focus(); }, []);
    useEffect(() => { emitUi("ui.reminder", { action: "open", nodeId, channel }); }, [nodeId]);
    useEffect(() => {
        const escape = (event) => { if (event.key === "Escape")
            onClose(); };
        window.addEventListener("keydown", escape);
        return () => window.removeEventListener("keydown", escape);
    }, [onClose]);
    useEffect(() => {
        setChannel(fixedEmail ? "email" : recipient?.channel ?? "email");
        setOpenedText(null);
        setAttempted(null);
        setRecordedEntry(null);
    }, [nodeId, node?.ownerId, node?.ownerVersion, recipient?.id, fixedEmail]);
    useEffect(() => {
        if (recorded)
            return;
        let current = true;
        setGrant(null);
        setLinkError("");
        setOpenedText(null);
        if (blocked || !node || !recipient)
            return;
        makeTaskAccessGrant(state, nodeId, candidate?.waitingRequestId).then(value => {
            if (!current)
                return;
            if (alreadySaved(getState(), taskAccessToken(value)) || tryDispatch({ type: "issueTaskAccessGrant", grant: value }))
                setGrant(value);
            else
                setLinkError("Could not save this task link in this browser. Close and reopen the reminder after restoring saving.");
        }).catch(() => { if (current)
            setLinkError("Could not prepare this task link. Close and reopen the reminder."); });
        return () => { current = false; };
    }, [nodeId, node?.ownerId, node?.ownerVersion, recipient?.id, candidate?.id, state.today, state.demoLinkKey, blocked, recorded]);
    function confirm() {
        if (!ready || !mail || !grant)
            return;
        const snapshot = { ...mail, channel, preparedOn: state.today, accessId: grant.id };
        setAttempted(snapshot);
        setRecordedEntry(null);
        const before = getState();
        const oldNudges = new Set(before.nudges.map(n => n.id));
        const oldDeliveries = new Set(remindersEnabled(before) ? before.reminderRuntime.deliveries.map(d => d.id) : []);
        const saved = enabled && candidate
            ? tryDispatch({ type: "confirmPlannedReminder", candidateId: candidate.id, via: platypusSends ? "platypus" : "manual", message: snapshot })
            : tryDispatch({ type: "confirmNudgeSent", nodeId, channel, text: mail.text, via: platypusSends ? "platypus" : "president", message: snapshot });
        if (!saved)
            return;
        const after = getState();
        const delivery = remindersEnabled(after) ? after.reminderRuntime.deliveries.find(d => !oldDeliveries.has(d.id) && sameMessage(d.message, snapshot)) : undefined;
        const nudge = after.nudges.find(n => !oldNudges.has(n.id) && sameMessage(n.message, snapshot));
        if (delivery)
            setRecordedEntry({ kind: "delivery", id: delivery.id });
        else if (nudge)
            setRecordedEntry({ kind: "nudge", id: nudge.id });
    }
    const fullMessage = channel === "email" ? mail?.body ?? "" : mail?.text ?? "";
    const draftUrl = mail ? composeUrl(channel, fullMessage, mail.subject) : "";
    const preview = mail?.body.replace(`Open task: ${mail.taskUrl}`, "").trim();
    return _jsxs("aside", { className: "panel nudge-panel reminder-composer", role: "dialog", "aria-labelledby": "nudge-heading", "data-testid": "nudge-panel", children: [_jsxs("div", { className: "panel-head", children: [_jsx("span", { className: "eyebrow", children: "Email preview" }), _jsx("button", { type: "button", className: "btn btn-quiet", "aria-label": "Close reminder", onClick: onClose, children: "\u2715" })] }), _jsx("h2", { id: "nudge-heading", ref: heading, tabIndex: -1, children: recipient?.name ?? "Reminder" }), candidate?.waitingRequestId && _jsxs("p", { className: "small muted", children: ["A request for help with ", facts?.title, "."] }), mail ? _jsxs("section", { className: "rc-mail", "aria-label": "Reminder email", children: [_jsx("h3", { children: mail.subject }), _jsx("div", { className: "rc-body", "data-testid": "nudge-body", children: preview?.split("\n\n").map((part, index) => part.startsWith("Task due:") ? _jsx("p", { className: "rc-due", children: _jsx("strong", { children: part }) }, index) : _jsx("p", { children: part }, index)) }), usable && _jsx("a", { className: "btn rc-task-entry", href: mail.taskUrl, target: "_blank", rel: "noreferrer", children: "Open task" })] }) : !blocked && !linkError ? _jsx("p", { className: "small muted", role: "status", children: "Preparing your task link\u2026" }) : null, !recorded && _jsxs("div", { className: "rc-delivery", children: [fixedEmail ? _jsx("p", { className: "small muted", children: "Delivery: Email" }) : _jsxs("label", { className: "composer-channel", children: ["Preferred channel", _jsx("select", { "aria-label": "Preferred channel", value: channel, onChange: event => { setChannel(event.target.value); setOpenedText(null); }, children: [...new Set([recipient?.channel ?? "email", "email", "whatsapp", "sms"])].map(c => _jsxs("option", { value: c, children: [CHANNEL_LABEL[c], c === recipient?.channel ? " · preferred" : ""] }, c)) })] }), ready ? platypusSends ? _jsx("button", { type: "button", className: "btn btn-primary", "data-testid": "approve-send", onClick: confirm, children: "Send" })
                        : _jsxs(_Fragment, { children: [_jsxs("a", { className: "btn btn-primary", href: draftUrl, target: channel === "sms" ? undefined : "_blank", rel: "noreferrer", onClick: () => setOpenedText(mail.text), children: ["Open ", CHANNEL_LABEL[channel], " draft"] }), openedText === mail?.text && _jsx("button", { type: "button", className: "btn", onClick: confirm, children: "I sent this reminder" })] })
                        : _jsx("button", { type: "button", className: "btn", disabled: true, children: "Reminder unavailable" })] }), recorded ? _jsx("p", { className: "small good-text", role: "status", children: recordedByPerson ? "Recorded as sent by you. The app cannot verify delivery." : "Sent." })
                : _jsxs(_Fragment, { children: [(blocked || emailProblem || linkError) && _jsx("p", { className: "small warn-text", role: "status", children: blocked ?? emailProblem ?? linkError }), mail && !mail.checked && !blocked && _jsx("p", { className: "small warn-text", role: "status", children: "Review the task wording or details before preparing this message." }), attempted && _jsx("p", { className: "small warn-text", role: "status", children: "This reminder was not recorded. Review the latest task details before trying again." })] })] });
}
