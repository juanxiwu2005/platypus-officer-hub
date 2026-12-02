import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useId } from "react";
import { MAX_ANSWER_TEXT } from "../../data/playbook";
/**
 * The answer part of both Playbook forms in Details (New question, Add your experience): the answer type (Tip or Club rule, only for
 * the club's managers, as a `.seg` choice like the app's other choices), the text and the demo note.
 */
export function AnswerFields({ manage, kind, setKind, text, setText, label = "Answer", autoFocus }) {
    const id = useId();
    return _jsxs(_Fragment, { children: [manage && _jsxs("div", { className: "field pb-kind", children: [_jsx("span", { id: `${id}-kind`, children: "Answer type" }), _jsx("div", { className: "seg", role: "group", "aria-labelledby": `${id}-kind`, "aria-describedby": `${id}-kind-hint`, "data-testid": "pb-kind", children: ["experience", "club"].map(k => _jsx("button", { type: "button", "aria-pressed": kind === k, onClick: () => setKind(k), children: k === "club" ? "Club rule" : "Tip" }, k)) }), _jsx("span", { className: "small muted", id: `${id}-kind-hint`, children: "Club rule: what the club always does. Tip: what worked for you." })] }), _jsxs("label", { className: "field", children: [_jsx("span", { children: label }), _jsx("textarea", { rows: 4, maxLength: MAX_ANSWER_TEXT, value: text, onChange: e => setText(e.target.value), autoFocus: autoFocus, "aria-describedby": `${id}-note` })] }), _jsxs("p", { className: "small muted pb-note", id: `${id}-note`, children: [text.length, "/", MAX_ANSWER_TEXT] })] });
}
