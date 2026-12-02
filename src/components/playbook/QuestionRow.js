import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useState } from "react";
import { useStore } from "../../data/store";
import { answerSet, canDeleteQuestion, canEditQuestion, MAX_QUESTION_TEXT, playbookOf, reportsOn } from "../../data/playbook";
import { playbookAskContext } from "../../lib/playbookAsk";
import { useRail } from "../rail/RailContext";
import { MenuButton } from "../workflowLibrary/MenuButton";
import { CategorySelect, Chevron, Dots, focusSoon, KIND_LABEL, playbookDispatch, rowButton, Spark, ThumbUp } from "./shared";
/**
 * One question (Playbook design A, Juanxi 2026-12-02): a compact row with the question, the chevron and an Ask AI icon button. The
 * row expands in place (AGENTS.md §6 Playbook exception) to a short list of its answers, each a button: a small bullet, the text,
 * and on the right the answer type (with "Reported" and the score on hover). Pressing an answer opens it in Details and marks it
 * selected; pressing it again clears both. Its answers are rendered only while the row is open, so closed rows add no words.
 *
 * Research log: the row's button, its Ask AI button and each answer carry `data-log-name`, so a press is logged by a fixed name and
 * the club's text never enters the log; their accessible names still name the question or the answer.
 */
export function QuestionRow({ q, read, open, onToggle, onDelete, viewer, selectedId, onPick, showAll, onShowAll }) {
    const { state } = useStore();
    const rail = useRail();
    const headId = `pb-q-${q.id}`;
    // The question's own actions sit in its head row while it is open, so they take no line of their own (Juanxi, 2026-12-02).
    const [editingQuestion, setEditingQuestion] = useState(false);
    const [confirming, setConfirming] = useState(false);
    const menu = open ? [
        ...(canEditQuestion(state, q) ? [{ label: "Edit question", onSelect: () => setEditingQuestion(true) }] : []),
        ...(canDeleteQuestion(state, q) ? [{ label: "Delete question", onSelect: () => { setConfirming(true); focusSoon(() => document.querySelector(`#${headId}-answers [data-confirm]`)); } }] : []),
    ] : [];
    const askAi = () => {
        const context = playbookAskContext(state, q.id);
        if (context)
            rail.askAbout(context);
        else
            rail.ask(q.text, false);
    };
    return _jsxs("li", { className: `pb-q${read ? " is-read" : ""}${open ? " is-open" : ""}${menu.length ? " has-menu" : ""}`, "data-testid": "pb-question", "data-question-id": q.id, children: [_jsxs("div", { className: "pb-q-head", children: [_jsxs("button", { type: "button", className: "pb-q-btn", id: headId, "data-log-name": "Playbook question", "aria-expanded": open, "aria-controls": open ? `${headId}-answers` : undefined, onClick: () => { if (open) {
                            setConfirming(false);
                            setEditingQuestion(false);
                        } onToggle(); }, children: [_jsx("span", { className: "pb-q-text", children: q.text }), !read && _jsx("span", { className: "pb-new", children: "New" }), _jsx(Chevron, {})] }), _jsx("button", { type: "button", className: "btn small icon-btn pb-ask", "data-log-name": "Playbook Ask AI", "aria-label": `Ask AI about ${q.text}`, title: "Ask AI", onClick: askAi, children: _jsx(Spark, {}) }), menu.length > 0 && _jsx("span", { className: "pb-q-more", children: _jsx(MenuButton, { label: _jsx(Dots, {}), ariaLabel: "More actions for this question", className: "pb-icon pb-more", items: menu }) })] }), open && _jsx(Answers, { q: q, viewer: viewer, id: `${headId}-answers`, labelledBy: headId, onDelete: onDelete, selectedId: selectedId, onPick: onPick, showAll: showAll, onShowAll: onShowAll, editingQuestion: editingQuestion, onEdited: () => setEditingQuestion(false), confirming: confirming, onNoDelete: () => setConfirming(false) })] });
}
function Answers({ q, viewer, id, labelledBy, onDelete, selectedId, onPick, showAll, onShowAll, editingQuestion, onEdited, confirming, onNoDelete }) {
    const { state } = useStore();
    const set = answerSet(state, q.id);
    const toRow = () => focusSoon(() => rowButton(q.id));
    const toMenu = () => focusSoon(() => rowButton(q.id)?.closest(".pb-q-head")?.querySelector("[aria-haspopup=menu]") ?? rowButton(q.id));
    const primaries = [set.rule, set.club, set.experience].filter((a) => !!a);
    const shown = showAll ? [...primaries, ...set.alternates] : primaries;
    const hidden = showAll ? 0 : set.alternates.length;
    const answerCount = playbookOf(state).answers.filter(a => a.questionId === q.id).length;
    return _jsxs("div", { className: "pb-answers", id: id, role: "region", "aria-labelledby": labelledBy, children: [editingQuestion && _jsx(EditQuestion, { q: q, onDone: () => { onEdited(); toRow(); } }), primaries.length === 0 && _jsxs("p", { className: "muted pb-none", children: ["No answer yet.", viewer.officer && _jsxs(_Fragment, { children: [" ", _jsx("button", { type: "button", className: "link", onClick: () => onPick(null), children: "Add the first one" })] })] }), shown.map(a => _jsx(AnswerRow, { a: a, selected: a.id === selectedId, onPick: () => onPick(a) }, a.id)), (hidden > 0 || confirming) && _jsx("div", { className: "pb-row-foot", children: confirming
                    ? _jsx(Confirm, { text: answerCount ? `Delete this question and its ${answerCount === 1 ? "answer" : `${answerCount} answers`}?` : "Delete this question?", onYes: onDelete, onNo: () => { onNoDelete(); toMenu(); } })
                    : _jsxs("button", { type: "button", className: "link pb-more-answers", onClick: () => {
                            const first = set.alternates[0]?.id;
                            onShowAll();
                            focusSoon(() => document.querySelector(`[data-answer-id="${first}"]`) ?? rowButton(q.id));
                        }, children: [hidden, " more"] }) })] });
}
/** One answer in an open row: a button that opens it in Details. */
function AnswerRow({ a, selected, onPick }) {
    const { state } = useStore();
    const reported = reportsOn(state, a.id).length > 0;
    return _jsxs("button", { type: "button", className: `pb-ans${selected ? " is-selected" : ""}`, "data-testid": "pb-answer", "data-kind": a.kind, "data-answer-id": a.id, "data-log-name": "Playbook answer", "aria-pressed": selected, onClick: onPick, children: [_jsx("span", { className: "pb-ans-text", children: a.text }), _jsxs("span", { className: "pb-ans-side", children: [_jsxs("span", { className: "pb-hover", children: [reported && _jsx("span", { className: "pb-flag", children: "Reported" }), a.kind !== "rule" && _jsxs("span", { className: "pb-score", "aria-hidden": "true", children: [_jsx(ThumbUp, {}), a.votes.up.length] })] }), _jsx("span", { className: `pb-flair pb-flair-${a.kind}`, children: KIND_LABEL[a.kind] }), _jsx("span", { className: "pb-hover pb-go", "aria-hidden": "true", children: "\u203A" })] })] });
}
/** The inline "Delete …? Delete / Cancel" (no dialog). The Delete button gets the focus when it appears. */
function Confirm({ text, onYes, onNo }) {
    return _jsxs("div", { className: "pb-confirm", role: "group", "aria-label": text, "data-testid": "pb-confirm", onKeyDown: e => { if (e.key === "Escape") {
            e.preventDefault();
            onNo();
        } }, children: [_jsx("span", { children: text }), _jsx("button", { type: "button", className: "btn small pb-delete", "data-confirm": true, onClick: onYes, children: "Delete" }), _jsx("button", { type: "button", className: "btn small btn-quiet", onClick: onNo, children: "Cancel" })] });
}
function EditQuestion({ q, onDone }) {
    const { state, dispatch } = useStore();
    const [text, setText] = useState(q.text);
    const [category, setCategory] = useState(q.category);
    return _jsxs("form", { className: "pb-form", "aria-label": "Edit question", onSubmit: e => {
            e.preventDefault();
            if (text.trim())
                dispatch(playbookDispatch({ kind: "editQuestion", questionId: q.id, text, category }));
            onDone();
        }, children: [_jsxs("label", { className: "field", children: [_jsx("span", { children: "Question" }), _jsx("input", { maxLength: MAX_QUESTION_TEXT, value: text, onChange: e => setText(e.target.value), autoFocus: true })] }), _jsx(CategorySelect, { state: state, value: category, onChange: setCategory }), _jsxs("div", { className: "action-row", children: [_jsx("button", { className: "btn btn-primary small", disabled: !text.trim(), children: "Save" }), _jsx("button", { type: "button", className: "btn small", onClick: onDone, children: "Cancel" })] })] });
}
