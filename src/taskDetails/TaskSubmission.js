import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { useStore } from "../data/store";
import { isOfficer, isPresident } from "../data/permissions";
import { isBudgetControlledNode } from "../engine/eventBudget";
import { MAX_FILES, MAX_TOTAL_BYTES, safeTaskUrl, saveFailedText, taskWork } from "./data";
import { downloadTaskAttachment } from "./attachments";
import { taskAttachmentBlob } from "./fileStorage";
import { taskDraftSession } from "./drafts";
import { taskWorkActor } from "./authorization";
import { doneSlotKey, useDoneSlot } from "./completion";
export function TaskSubmission({ node, actorId, authorization, readOnly = false }) {
    const { state } = useStore();
    const work = useMemo(() => taskWork(node), [node]);
    const editable = !readOnly && !!work && taskWorkActor(state, node.id, authorization) === actorId && state.people.some(p => p.id === actorId && isOfficer(p)) && (node.ownerId === actorId || isPresident(state, actorId)) && node.status !== "unclaimed";
    if (!work)
        return _jsx("section", { className: "task-submission", "data-testid": "task-submission", children: _jsx("p", { role: "alert", children: "This saved submission needs recovery before it can be edited." }) });
    return editable ? _jsx(EditableSubmission, { node: node, actorId: actorId, authorization: authorization, work: work }, `${node.id}:${actorId}:${node.ownerId}:${node.ownerVersion ?? 0}`) : _jsx(ReadSubmission, { node: node, work: work });
}
function ReadSubmission({ node, work }) {
    const { state } = useStore(), published = work.submissions.at(-1);
    const [error, setError] = useState("");
    return _jsxs("section", { className: "task-submission", "aria-label": "Task submission", "data-testid": "task-submission", children: [_jsxs("div", { className: "task-details-field", children: [_jsx("span", { children: "Details" }), _jsx("span", { className: "task-submission-readback", children: published ? published.details || "No note added." : "No details submitted yet." })] }), node.draftLink && safeTaskUrl(node.draftLink) && _jsx("a", { className: "small", href: node.draftLink, target: "_blank", rel: "noreferrer", children: "Open current draft \u2197" }), !!published?.attachmentIds.length && _jsx("ul", { className: "task-file-list", "aria-label": "Attachments", children: work.files.filter(f => published.attachmentIds.includes(f.id)).map(file => _jsx("li", { children: _jsxs("button", { type: "button", className: "task-file-download", "aria-label": `Download ${file.name}`, onClick: () => { void downloadTaskAttachment(file).catch(() => setError("This saved file could not be downloaded. Please restore its full export or try again.")); }, children: [_jsx("span", { "aria-hidden": "true", children: "\u25A4" }), _jsx("span", { children: file.name })] }) }, file.id)) }), published && _jsxs("p", { className: "small muted", children: ["Submitted by ", state.people.find(p => p.id === published.authorId)?.name ?? "Former teammate", " \u00B7 ", published.savedOn] }), node.status === "unclaimed" && _jsx("p", { className: "small muted", children: "Claim this task before adding your submission." }), error && _jsx("p", { className: "small late-text", role: "alert", children: error })] });
}
/**
 * S3: the Undo mark done offer outlives closing Task Details, so the task can be reopened from the Tasks page's Done group.
 * It lives in memory only (a reload drops it; then Reopen in Task Details reopens it) and undoCompletion still checks every guard.
 */
const undoOffers = new Map();
function EditableSubmission({ node, actorId, authorization, work }) {
    const { state, tryDispatch, saveProblem, getState } = useStore();
    const detailsId = useId(), input = useRef(null), section = useRef(null), detailsBox = useRef(null);
    const initialRecord = work.drafts.find(d => d.authorId === actorId) ?? work.submissions.at(-1);
    const session = useMemo(() => taskDraftSession({ workspaceKey: state.demoLinkKey, nodeId: node.id, actorId, ownerId: node.ownerId, ownerVersion: node.ownerVersion ?? 0, workRevision: work.revision, details: initialRecord?.details ?? "", files: (initialRecord?.attachmentIds ?? []).flatMap(id => work.files.find(f => f.id === id) ?? []), hasDraft: work.drafts.some(d => d.authorId === actorId) }), [state.demoLinkKey, node.id, node.ownerId, node.ownerVersion, actorId]);
    const draft = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
    const [error, setError] = useState(""), [notice, setNotice] = useState(""), [submitting, setSubmitting] = useState(false), [missing, setMissing] = useState(false);
    const undoKey = `${state.demoLinkKey}:${node.id}:${actorId}:${authorization?.kind ?? ""}`;
    const [undo, setUndoState] = useState(() => { const kept = undoOffers.get(undoKey); return kept && kept.revision === work.revision && kept.ownerId === node.ownerId && kept.ownerVersion === (node.ownerVersion ?? 0) ? kept : null; });
    const setUndo = (offer) => { if (offer)
        undoOffers.set(undoKey, offer);
    else
        undoOffers.delete(undoKey); setUndoState(offer); };
    const alive = useRef(true), undoButton = useRef(null), [focusUndo, setFocusUndo] = useState(false);
    // Juanxi (2026-11-28): one completion button only, Submit & mark done below Details; its Undo shows beside the status.
    const slot = useDoneSlot(doneSlotKey(node.id, actorId, authorization));
    useEffect(() => { if (focusUndo && undo && !submitting) {
        undoButton.current?.focus();
        setFocusUndo(false);
    } }, [focusUndo, undo, submitting]);
    useEffect(() => { alive.current = true; return () => { alive.current = false; void session.flush().catch(() => { }); }; }, [session]);
    useEffect(() => { const published = work.submissions.at(-1); session.adoptPublished(published?.details ?? "", (published?.attachmentIds ?? []).flatMap(id => work.files.find(f => f.id === id) ?? []), work.revision); }, [session, work, draft.loading]);
    function addFiles(selected) {
        if (!selected?.length)
            return;
        setError("");
        setNotice("");
        try {
            session.addFiles(Array.from(selected));
        }
        catch (e) {
            setError(e instanceof Error ? e.message : "These files could not be added.");
        }
        finally {
            if (input.current)
                input.current.value = "";
        }
    }
    async function submit() {
        setError("");
        setNotice("");
        setMissing(false);
        // Juanxi (2026-11-27): Details are required to submit or mark done, so the team sees the result. Files are optional.
        if (!session.getSnapshot().details.trim()) {
            setMissing(true);
            detailsBox.current?.focus();
            return;
        }
        setSubmitting(true);
        const startingStatus = getState().nodes.find(n => n.id === node.id)?.status;
        try {
            await session.flush();
            const current = session.getSnapshot();
            if (!current.details.trim()) {
                setMissing(true);
                detailsBox.current?.focus();
                return;
            }
            if (current.files.length > MAX_FILES || current.files.reduce((sum, f) => sum + f.size, 0) > MAX_TOTAL_BYTES)
                throw new Error("Keep up to 3 current attachments, 2 MB each and 5 MB in total.");
            await Promise.all(current.files.map(taskAttachmentBlob));
            if (getState().demoLinkKey !== session.scope.workspaceKey || taskWorkActor(getState(), node.id, authorization) !== actorId)
                throw new Error("Your draft is saved, but the task viewer has changed. Return to the original task and member before submitting.");
            const before = getState().nodes.find(n => n.id === node.id);
            if (before.status !== startingStatus)
                throw new Error("The status changed. Review, then submit again.");
            const accepted = tryDispatch({ type: "saveTaskWork", nodeId: node.id, authorization, input: { details: current.details, attachments: current.files, expectedRevision: current.baseWorkRevision, expectedOwnerId: session.scope.ownerId, expectedOwnerVersion: session.scope.ownerVersion, submit: true } });
            const savedNode = getState().nodes.find(n => n.id === node.id), savedWork = savedNode && taskWork(savedNode), saved = savedWork?.submissions.at(-1);
            if (!accepted || !savedWork || savedWork.revision !== current.baseWorkRevision + 1 || saved?.authorId !== actorId || saved.details !== current.details.trim() || JSON.stringify(saved.attachmentIds) !== JSON.stringify(current.files.map(f => f.id)))
                throw new Error(saveFailedText(saveProblem(), "Submission not saved. Try again."));
            if (alive.current) {
                setNotice(savedNode?.status === "done" && before.status !== "done" ? "Marked done." : "Submitted.");
                const offerUndo = before.status !== "done" && savedNode?.status === "done" && authorization?.kind !== "legacy";
                if (offerUndo)
                    setUndo({ workspaceKey: session.scope.workspaceKey, status: before.status, waitingOn: before.waitingOn, waitingOnPersonId: before.waitingOnPersonId ?? null, revision: savedWork.revision, ownerVersion: before.ownerVersion ?? 0, ownerId: before.ownerId });
                if (slot && offerUndo)
                    setFocusUndo(true);
                else
                    section.current?.focus();
            }
            await session.submitted(savedWork.revision);
        }
        catch (e) {
            if (alive.current)
                setError(e instanceof Error ? e.message : "Submission not saved. Try again.");
        }
        finally {
            if (alive.current)
                setSubmitting(false);
        }
    }
    function undoCompletion() {
        setError("");
        const current = getState().nodes.find(n => n.id === node.id);
        if (!undo || getState().demoLinkKey !== undo.workspaceKey || !current || current.status !== "done" || taskWork(current)?.revision !== undo.revision || current.ownerId !== undo.ownerId || (current.ownerVersion ?? 0) !== undo.ownerVersion || taskWorkActor(getState(), node.id, authorization) !== actorId) {
            setError("This task has changed. Press Reopen instead.");
            return;
        }
        const reply = undo.status === "waiting" ? "waiting" : undo.status === "blocked" ? "help" : undo.status === "accepted" ? "todo" : "working";
        const input = { waitingOn: undo.waitingOn ?? "", waitingOnPersonId: undo.waitingOnPersonId };
        const accepted = tryDispatch(authorization?.kind === "access" ? { type: "taskAccessAction", token: authorization.token, update: { kind: reply === "help" ? "stuck" : reply, ...input } } : { type: "replyTask", nodeId: node.id, reply, input });
        if (!accepted || getState().nodes.find(n => n.id === node.id)?.status !== undo.status) {
            setError(saveFailedText(saveProblem(), "Task not reopened. Try again."));
            return;
        }
        setUndo(null);
        setNotice("Completion undone.");
    }
    const published = work.submissions.at(-1);
    const full = draft.files.length >= MAX_FILES; // the only state in which "+ Add files" says why it is off
    const completes = node.status !== "done" && !isBudgetControlledNode(node);
    const undoControl = undo && node.status === "done" && _jsx("button", { type: "button", ref: undoButton, className: "btn small", disabled: submitting, onClick: undoCompletion, children: "Undo mark done" });
    return _jsxs("section", { className: "task-submission", "aria-label": "Task submission", "data-testid": "task-submission", ref: section, tabIndex: -1, children: [_jsxs("div", { className: "task-details-field", children: [_jsx("label", { htmlFor: detailsId, children: "Details" }), _jsx("textarea", { id: detailsId, ref: detailsBox, value: draft.details, disabled: draft.loading || submitting, "aria-required": "true", "aria-invalid": missing || undefined, "aria-describedby": missing ? `${detailsId}-missing` : undefined, onChange: e => { session.setDetails(e.target.value); setNotice(""); if (e.target.value.trim())
                            setMissing(false); }, maxLength: 20000, rows: 6, placeholder: "Required: the result, location or reference numbers." }), missing && _jsx("p", { className: "small late-text task-details-missing", id: `${detailsId}-missing`, role: "alert", children: completes ? "Add the result in Details before you mark this done." : "Add the result in Details before you submit." })] }), node.draftLink && safeTaskUrl(node.draftLink) && _jsx("a", { className: "small", href: node.draftLink, target: "_blank", rel: "noreferrer", children: "Open current draft \u2197" }), draft.files.length > 0 && _jsx("ul", { className: "task-file-list", "aria-label": "Attachments", children: draft.files.map(file => _jsxs("li", { children: [_jsxs("button", { type: "button", className: "task-file-download", "aria-label": `Download ${file.name}`, onClick: () => { void downloadTaskAttachment(file, session.pendingBlob(file)).catch(() => setError("This file could not be downloaded. Please try again.")); }, children: [_jsx("span", { "aria-hidden": "true", children: "\u25A4" }), _jsx("span", { children: file.name })] }), _jsx("button", { type: "button", className: "btn btn-quiet small", "aria-label": `Remove ${file.name}`, disabled: draft.loading || submitting, onClick: () => { session.removeFile(file.id); setNotice(""); }, children: "\u00D7" })] }, file.id)) }), _jsx("input", { ref: input, className: "sr-only", tabIndex: -1, type: "file", multiple: true, accept: ".pdf,.txt,.md,.csv,.docx,.xlsx,.png,.jpg,.jpeg,.webp", "aria-label": "Attach files", disabled: draft.loading || submitting, onChange: e => addFiles(e.target.files) }), _jsx("button", { type: "button", className: "btn task-add-files", disabled: draft.loading || submitting || full, "aria-describedby": full ? `${detailsId}-files-max` : undefined, onClick: () => input.current?.click(), children: "+ Add files" }), full && _jsxs("p", { className: "small muted task-file-limit", id: `${detailsId}-files-max`, "data-testid": "files-max", children: [MAX_FILES, " files max"] }), published && _jsxs("p", { className: "small muted task-submission-author", children: ["Submitted by ", state.people.find(p => p.id === published.authorId)?.name ?? "Former teammate", " \u00B7 ", published.savedOn] }), _jsxs("div", { className: "task-submit-actions", children: [_jsx("span", { className: "small muted", role: "status", "data-testid": "task-autosave-status", "aria-live": "polite", children: draft.loading ? "Opening draft…" : draft.error ? "Draft not saved." : draft.saving ? "Saving draft…" : draft.hasDraft ? "Draft saved" : "" }), _jsxs("div", { className: "task-inline-actions", children: [!slot && undoControl, _jsx("button", { type: "button", className: "btn btn-primary", disabled: draft.loading || submitting, onClick: () => { void submit(); }, children: submitting ? "Submitting…" : node.status === "done" ? "Update submission" : isBudgetControlledNode(node) ? "Submit result" : "Submit & mark done" })] })] }), draft.error && _jsxs("p", { className: "small late-text", role: "alert", children: [draft.error, " ", _jsx("button", { type: "button", className: "btn small", onClick: () => { void session.flush().catch(() => { }); }, children: "Retry saving draft" })] }), isBudgetControlledNode(node) && node.eventId && _jsxs("p", { className: "small muted", children: ["Completion is managed in ", _jsx(Link, { to: `/events?event=${encodeURIComponent(node.eventId)}&view=budget`, children: "Event Budget" }), "."] }), notice && _jsx("p", { role: "status", className: "small good-text", children: notice }), error && _jsx("p", { role: "alert", className: "small late-text", children: error }), slot && undoControl && createPortal(undoControl, slot)] });
}
