import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useId, useRef, useState } from "react";
import { useStore } from "../../data/store";
import { answerSet, canDeleteAnswer, canEditAnswer, canReport, liveQuestion, MAX_QUESTION_TEXT, MAX_REPORT_NOTE, newPlaybookId, playbookOf, REPORT_REASONS, reportsOn } from "../../data/playbook";
import { policySourceById } from "../../data/policyCatalog";
import { sourceName } from "../../lib/sourceNames";
import { similarQuestions } from "../../lib/playbookMatch";
import { useRail } from "../rail/RailContext";
import { AnswerFields } from "./AnswerFields";
import { capital, CategorySelect, categoriesOf, dayLabel, KIND_LABEL, managerWho, permissionLine, playbookDispatch, playbookViewer, previewPlaybook, REASON_LABEL, showInPlaybook, ThumbDown, ThumbUp } from "./shared";
import "../../styles/pb-01-playbook.css";
/*
 * Playbook Details (design A, Juanxi 2026-12-02), in the shared right rail and built like Event Details: a serif heading with a
 * tag, two-column facts, a footer with Edit on the left, and confirmations in the same grey box. One answer shows its source,
 * when it was last updated, thumbs up and down (one vote per officer; a thumbs down asks whether to report it) and any reports;
 * "This is wrong", Edit (which shows the answer type and lets the managers switch Tip and Club rule) and Delete (with Undo) follow
 * Settings › Playbook (round 2, Juanxi 2026-12-02). Below it, "+ Add your experience" answers the same question. Loaded on demand with the rail.
 */
const kindTag = (kind) => _jsx("span", { className: `pb-flair pb-flair-${kind}`, "data-testid": "pb-detail-kind", children: KIND_LABEL[kind] });
export function PlaybookAnswerDetail({ questionId, answerId, compose }) {
    const { state, dispatch } = useStore();
    const viewer = playbookViewer(state);
    const act = (x) => dispatch(playbookDispatch(x));
    const p = playbookOf(state);
    const q = liveQuestion(p, questionId);
    const a = answerId ? p.answers.find(x => x.id === answerId) : undefined;
    const [mode, setMode] = useState("view");
    const [gone, setGone] = useState(null);
    const [undoError, setUndoError] = useState(null);
    const [askReport, setAskReport] = useState(false);
    if (gone && !a)
        return _jsx("section", { className: "pb-detail", "aria-label": "Answer details", "data-testid": "pb-detail", children: _jsxs("div", { className: "mini-card", role: "status", "data-testid": "pb-deleted", children: [_jsxs("b", { children: [KIND_LABEL[gone.kind], " deleted."] }), _jsx("span", { className: "small muted", children: gone.text }), undoError && _jsx("span", { className: "small late-text", role: "alert", children: undoError }), _jsx("div", { className: "action-row", children: _jsx("button", { type: "button", className: "btn btn-quiet small", "data-testid": "pb-undo-delete", onClick: () => {
                                const action = { kind: "restoreAnswer", answer: gone };
                                const check = previewPlaybook(state, [action]);
                                if (check.error !== null) {
                                    setUndoError("It can't come back now.");
                                    return;
                                }
                                act(action);
                                setGone(null);
                                setMode("view");
                            }, children: "Undo" }) })] }) });
    if (!q)
        return _jsx("p", { className: "empty", children: "This question is no longer in the Playbook." });
    if (answerId && !a)
        return _jsx("p", { className: "empty", children: "This answer is no longer in the Playbook." });
    return _jsxs("section", { className: "pb-detail", "aria-label": "Answer details", "data-testid": "pb-detail", children: [_jsxs("header", { className: "event-detail-head", children: [_jsx("h2", { children: q.text }), a && kindTag(a.kind)] }), !a
                ? _jsx("p", { className: "muted pb-detail-none", children: "No answer yet." })
                : mode === "edit"
                    ? _jsx(EditAnswer, { a: a, onDone: () => setMode("view") })
                    : _jsx(AnswerFacts, { a: a, viewer: viewer, onDown: setAskReport }), a && mode === "view" && askReport && canReport(state, a) && _jsxs("div", { className: "mini-card", role: "status", "data-testid": "pb-down-ask", children: [_jsxs("b", { children: ["Is something wrong with this ", KIND_LABEL[a.kind].toLowerCase(), "?"] }), _jsxs("span", { className: "small muted", children: ["A report tells ", managerWho(state), " what to fix."] }), _jsxs("div", { className: "action-row", children: [_jsx("button", { type: "button", className: "btn small", "data-testid": "pb-down-report", onClick: () => { setAskReport(false); setMode("report"); }, children: "Report it" }), _jsx("button", { type: "button", className: "btn btn-quiet small", onClick: () => setAskReport(false), children: "Not now" })] })] }), a && mode === "report" && _jsx(ReportForm, { a: a, onDone: () => setMode("view") }), a && mode === "delete" && _jsxs("div", { className: "event-confirm", role: "group", "aria-label": `Delete this ${KIND_LABEL[a.kind].toLowerCase()}?`, "data-testid": "pb-delete-confirm", children: [_jsxs("b", { children: ["Delete this ", KIND_LABEL[a.kind].toLowerCase(), "?"] }), _jsx("span", { className: "small muted", children: "It is removed from the Playbook for every officer. You can undo right after." }), _jsxs("div", { className: "action-row", children: [_jsx("button", { type: "button", className: "btn btn-danger", "data-testid": "pb-delete-yes", autoFocus: true, onClick: () => { act({ kind: "deleteAnswer", answerId: a.id }); setGone(a); setUndoError(null); }, children: "Delete" }), _jsx("button", { type: "button", className: "btn", onClick: () => setMode("view"), children: "Go back" })] })] }), a && mode === "view" && _jsx(Footer, { a: a, onEdit: () => setMode("edit"), onReport: () => setMode("report"), onDelete: () => setMode("delete") }), viewer.officer && mode === "view" && _jsx(Composer, { q: q, viewer: viewer, open: compose || !a }, `${q.id}:${a?.id ?? ""}`)] });
}
function AnswerFacts({ a, viewer, onDown }) {
    const { state, dispatch } = useStore();
    const reports = reportsOn(state, a.id);
    const mine = reports.find(r => r.by === viewer.id);
    // One vote per officer: thumbs up and thumbs down are one choice, so pressing the other moves the vote and pressing it again takes it back.
    const up = a.votes.up.includes(viewer.id), down = a.votes.down.includes(viewer.id), ups = a.votes.up.length, downs = a.votes.down.length;
    const vote = (v) => { dispatch(playbookDispatch({ kind: "vote", answerId: a.id, vote: v })); onDown(v === -1); };
    return _jsxs(_Fragment, { children: [_jsx("p", { className: "pb-detail-text", "data-testid": "pb-detail-text", children: a.text }), _jsxs("dl", { className: "event-facts", "data-testid": "pb-facts", children: [_jsxs("div", { children: [_jsx("dt", { children: "Source" }), _jsx("dd", { children: _jsx(Source, { state: state, a: a }) })] }), _jsxs("div", { children: [_jsx("dt", { children: "Last updated" }), _jsx("dd", { children: _jsx("time", { dateTime: a.verifiedOn ?? a.on, children: dayLabel(a.verifiedOn ?? a.on) }) })] }), reports.length > 0 && _jsxs("div", { children: [_jsx("dt", { children: "Reports" }), _jsxs("dd", { className: "late-text", "data-testid": "pb-reports", children: [reports.length, " open \u00B7 ", REASON_LABEL[reports[0].reason]] })] })] }), a.kind !== "rule" && (viewer.canVote
                ? _jsxs("div", { className: "pb-votes", role: "group", "aria-label": "Your vote", "data-testid": "pb-votes", children: [_jsxs("button", { type: "button", className: "pb-vote", "aria-pressed": up, "aria-label": `Helpful, ${ups}`, "data-testid": "pb-vote-up", onClick: () => vote(up ? 0 : 1), children: [_jsx(ThumbUp, {}), _jsx("span", { "aria-hidden": "true", children: ups })] }), _jsxs("button", { type: "button", className: "pb-vote", "aria-pressed": down, "aria-label": `Not helpful, ${downs}`, "data-testid": "pb-vote-down", onClick: () => vote(down ? 0 : -1), children: [_jsx(ThumbDown, {}), _jsx("span", { "aria-hidden": "true", children: downs })] })] })
                : _jsxs("p", { className: "pb-votes small muted", "data-testid": "pb-score", children: [_jsx(ThumbUp, {}), " ", ups, " ", _jsx(ThumbDown, {}), " ", downs] })), _jsx("p", { className: "small muted pb-detail-rights", "data-testid": "pb-rights", children: permissionLine(state, a.kind) }), mine && _jsxs("div", { className: "mini-card", role: "status", "data-testid": "pb-my-report", children: [_jsxs("b", { children: ["You reported this: ", REASON_LABEL[mine.reason]] }), _jsx("span", { className: "small muted", children: a.kind === "rule" ? "The Platypus team will check the school document. The answer shows Reported until then." : `${capital(managerWho(state))} sees it on this answer and can edit or delete it.` })] })] });
}
function Source({ state, a }) {
    if (a.kind === "rule" && a.policyId) {
        const name = sourceName(a.policyId), url = policySourceById(a.policyId)?.sourceUrl ?? null;
        return url ? _jsxs("a", { href: url, target: "_blank", rel: "noreferrer", children: [name, " ", _jsx("span", { "aria-hidden": "true", children: "\u2197" })] }) : _jsx(_Fragment, { children: name });
    }
    const author = a.authorId ? state.people.find(x => x.id === a.authorId) : undefined;
    if (!author)
        return _jsx(_Fragment, { children: "Club" });
    const role = state.roles.find(r => r.id === author.roleId);
    return _jsxs(_Fragment, { children: [author.name, role && _jsxs("span", { className: "muted", children: [" \u00B7 ", author.leftOn ? `Former ${role.displayName}` : role.displayName] })] });
}
function Footer({ a, onEdit, onReport, onDelete }) {
    const { state } = useStore();
    const edit = canEditAnswer(state, a), report = canReport(state, a), del = canDeleteAnswer(state, a);
    if (!edit && !report && !del)
        return null;
    return _jsxs("footer", { className: "event-detail-foot", "data-testid": "pb-detail-foot", children: [edit && _jsx("button", { type: "button", className: "btn", "data-testid": "pb-edit", onClick: onEdit, children: "Edit" }), _jsx("span", { className: "spacer" }), report && _jsx("button", { type: "button", className: "btn", "data-testid": "pb-report", onClick: onReport, children: "This is wrong" }), del && _jsx("button", { type: "button", className: "btn btn-quiet late-text", "data-testid": "pb-delete", onClick: onDelete, children: "Delete" })] });
}
/** Edit: the answer type shows first; the managers can switch it between Tip and Club rule (a school rule is never edited). */
function EditAnswer({ a, onDone }) {
    const { state, dispatch } = useStore();
    const manage = playbookViewer(state).manage;
    const [text, setText] = useState(a.text);
    const [kind, setKind] = useState(a.kind === "club" ? "club" : "experience");
    return _jsxs("form", { className: "pb-detail-form", "data-testid": "pb-edit-form", onSubmit: e => {
            e.preventDefault();
            if (!text.trim())
                return;
            if (text.trim() !== a.text || kind !== a.kind)
                dispatch(playbookDispatch({ kind: "editAnswer", answerId: a.id, text, ...(kind !== a.kind ? { answerKind: kind } : {}) }));
            onDone();
        }, children: [!manage && _jsxs("p", { className: "small muted pb-detail-rights", "data-testid": "pb-edit-kind", children: ["You are editing a ", KIND_LABEL[a.kind].toLowerCase(), ". Only ", managerWho(state), " can change its type."] }), _jsx(AnswerFields, { manage: manage, kind: kind, setKind: setKind, text: text, setText: setText, autoFocus: true }), _jsxs("div", { className: "action-row", children: [_jsx("button", { type: "submit", className: "btn btn-primary", disabled: !text.trim(), children: "Save" }), _jsx("button", { type: "button", className: "btn", onClick: onDone, children: "Cancel" })] })] });
}
/** The four reasons of "This is wrong", as radios (exported for the stylesheet guard in src/test/playbookAnswerType.test.tsx). */
export function ReasonChoices({ name, value, onChange }) {
    return _jsx("div", { className: "pb-reasons", role: "radiogroup", "aria-label": "What is wrong?", children: REPORT_REASONS.map(r => _jsxs("label", { children: [_jsx("input", { type: "radio", name: name, value: r, checked: value === r, onChange: () => onChange(r) }), REASON_LABEL[r]] }, r)) });
}
function ReportForm({ a, onDone }) {
    const { state, dispatch } = useStore();
    const id = useId();
    const [reason, setReason] = useState("outdated");
    const [note, setNote] = useState("");
    return _jsxs("form", { className: "event-confirm", "aria-label": "What is wrong?", "data-testid": "pb-report-form", onSubmit: e => {
            e.preventDefault();
            dispatch(playbookDispatch({ kind: "report", id: newPlaybookId(state, "pr-"), answerId: a.id, reason, ...(note.trim() ? { note } : {}) }));
            onDone();
        }, children: [_jsx("b", { children: "What is wrong?" }), _jsx("span", { className: "small muted", children: a.kind === "rule" ? "It goes to the Platypus team, who check the school document. A fix reaches every club." : `It goes to ${managerWho(state)}, who can edit or delete it.` }), _jsx(ReasonChoices, { name: `${id}-reason`, value: reason, onChange: setReason }), _jsxs("label", { className: "field", children: [_jsx("span", { children: "What should it say? (optional)" }), _jsx("textarea", { rows: 3, maxLength: MAX_REPORT_NOTE, value: note, onChange: e => setNote(e.target.value) })] }), _jsxs("div", { className: "action-row", children: [_jsx("button", { type: "submit", className: "btn btn-primary", "data-testid": "pb-report-send", children: "Send report" }), _jsx("button", { type: "button", className: "btn", onClick: onDone, children: "Go back" })] })] });
}
/** "+ Add your experience" under an answer's Details: a new answer to the same question. */
function Composer({ q, viewer, open: startOpen }) {
    const { state, dispatch } = useStore();
    const rail = useRail();
    const [open, setOpen] = useState(startOpen);
    const [kind, setKind] = useState("experience");
    const [text, setText] = useState("");
    const [error, setError] = useState(null);
    const first = useRef(null);
    if (!open)
        return _jsx("div", { className: "pb-dadd", children: _jsx("button", { ref: first, type: "button", className: "btn pb-addbtn", "data-testid": "pb-compose", onClick: () => setOpen(true), children: "+ Add your experience" }) });
    return _jsxs("div", { className: "pb-dadd", "data-testid": "pb-composer", children: [_jsx("h3", { children: "Add your experience" }), _jsxs("form", { className: "pb-detail-form", "aria-label": "Add your experience", onSubmit: e => {
                    e.preventDefault();
                    if (!text.trim())
                        return;
                    const answerId = newPlaybookId(state, "pa-");
                    const action = { kind: "addAnswer", id: answerId, questionId: q.id, answerKind: viewer.manage ? kind : "experience", text };
                    const check = previewPlaybook(state, [action]);
                    if (check.error !== null) {
                        setError(check.error);
                        return;
                    }
                    dispatch(playbookDispatch(action));
                    showInPlaybook({ questionId: q.id, answerId });
                    rail.show({ kind: "playbookAnswer", questionId: q.id, answerId });
                }, children: [_jsx(AnswerFields, { manage: viewer.manage, kind: kind, setKind: setKind, text: text, setText: setText, label: "Your answer", autoFocus: true }), error && _jsx("p", { className: "small late-text", role: "alert", children: error }), _jsxs("div", { className: "action-row", children: [_jsx("button", { type: "submit", className: "btn btn-primary", disabled: !text.trim(), children: "Post" }), _jsx("button", { type: "button", className: "btn", onClick: () => { setOpen(false); setText(""); setError(null); }, children: "Cancel" })] })] })] });
}
/** "+ Add experience": a new question and its first answer, in Details. */
export function PlaybookNewDetail({ n, category: startCategory }) {
    const { state, dispatch } = useStore();
    const rail = useRail();
    const viewer = playbookViewer(state);
    const firstField = useRef(null);
    const cats = categoriesOf(state);
    const [question, setQuestion] = useState("");
    const [category, setCategory] = useState(startCategory && cats.some(c => c.id === startCategory) ? startCategory : cats[0].id);
    const [kind, setKind] = useState("experience");
    const [text, setText] = useState("");
    const [error, setError] = useState(null);
    const [posted, setPosted] = useState(null);
    useEffect(() => { firstField.current?.focus(); }, [n, posted]);
    if (!viewer.officer)
        return _jsx("p", { className: "empty", children: "Former officers can read the Playbook but not add to it." });
    if (posted)
        return _jsxs("section", { className: "pb-detail", "aria-label": "New question", "data-testid": "pb-new-detail", children: [_jsx("header", { className: "event-detail-head", children: _jsx("h2", { children: "New question" }) }), _jsxs("div", { className: "mini-card", role: "status", "data-testid": "pb-posted", children: [_jsxs("b", { children: ["Posted: ", posted] }), _jsx("div", { className: "action-row", children: _jsx("button", { type: "button", className: "btn", onClick: () => { setPosted(null); setQuestion(""); setText(""); setKind("experience"); setError(null); }, children: "Add another" }) })] })] });
    const similar = similarQuestions(state, question, { category })[0];
    const ready = !!question.trim() && !!text.trim();
    const useSimilar = (target) => {
        const set = answerSet(state, target.id), firstAnswer = set.rule ?? set.club ?? set.experience;
        showInPlaybook({ questionId: target.id });
        rail.show({ kind: "playbookAnswer", questionId: target.id, answerId: firstAnswer?.id, compose: true });
    };
    return _jsxs("section", { className: "pb-detail", "aria-label": "New question", "data-testid": "pb-new-detail", children: [_jsx("header", { className: "event-detail-head", children: _jsx("h2", { children: "New question" }) }), _jsx("p", { className: "small muted pb-detail-lede", children: "Officers see it in the Playbook as soon as you post it." }), _jsxs("form", { className: "pb-detail-form", onSubmit: e => {
                    e.preventDefault();
                    if (!ready)
                        return;
                    const questionId = newPlaybookId(state, "pq-");
                    const actions = [
                        { kind: "addQuestion", id: questionId, text: question, category, roleIds: "all" },
                        { kind: "addAnswer", id: newPlaybookId(state, "pa-"), questionId, answerKind: viewer.manage ? kind : "experience", text },
                    ];
                    // The model is pure: try the save first, and when it would be refused keep the form (and the text) with a short reason.
                    const check = previewPlaybook(state, actions);
                    if (check.error !== null) {
                        setError(check.error);
                        return;
                    }
                    for (const x of actions)
                        dispatch(playbookDispatch(x));
                    showInPlaybook({ questionId });
                    setPosted(question.trim());
                }, children: [_jsxs("label", { className: "field", children: [_jsx("span", { children: "Question" }), _jsx("input", { ref: firstField, "data-testid": "pb-new-question", maxLength: MAX_QUESTION_TEXT, placeholder: "e.g. Who signs a vendor contract?", value: question, onChange: e => setQuestion(e.target.value) })] }), _jsx("div", { "aria-live": "polite", children: similar && _jsxs("p", { className: "pb-similar", "data-testid": "pb-similar", children: ["Similar: ", similar.text, " ", _jsx("button", { type: "button", className: "link", onClick: () => useSimilar(similar), children: "Answer that one instead" })] }) }), _jsx(CategorySelect, { state: state, value: category, onChange: setCategory }), _jsx(AnswerFields, { manage: viewer.manage, kind: kind, setKind: setKind, text: text, setText: setText }), error && _jsx("p", { className: "small late-text", role: "alert", children: error }), _jsxs("div", { className: "action-row", children: [_jsx("button", { type: "submit", className: "btn btn-primary", "data-testid": "pb-new-post", disabled: !ready, children: "Post" }), _jsx("button", { type: "button", className: "btn", onClick: rail.closeDetail, children: "Discard" })] })] })] });
}
/** The rail's Details for the Playbook (one lazy chunk for both kinds). */
export default function PlaybookDetail({ d }) {
    return d.kind === "playbookNew" ? _jsx(PlaybookNewDetail, { n: d.n, category: d.category }) : _jsx(PlaybookAnswerDetail, { questionId: d.questionId, answerId: d.answerId, compose: !!d.compose });
}
