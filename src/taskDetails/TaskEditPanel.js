import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useStore } from "../data/store";
import { officers } from "../data/permissions";
import { saveFailedText, taskDefinitionKey, validTaskLinks } from "./data";
import { taskLinks } from "./links";
import { buildReminderFacts } from "../reminders/facts";
export function TaskEditPanel({ node, due, onClose }) {
    const { state, tryDispatch, saveProblem, getState } = useStore();
    const [title, setTitle] = useState(node.title), [instructions, setInstructions] = useState(node.instructions ?? buildReminderFacts(state, node.id)?.requirement ?? "");
    const [owner, setOwner] = useState(node.ownerId ?? ""), [date, setDate] = useState(due ?? "");
    const [links, setLinks] = useState(() => taskLinks(state, node).map((link, index) => ({ ...link, key: `existing-${index}` })));
    const [error, setError] = useState("");
    const base = useRef(taskDefinitionKey(node)), originalDate = useRef(due);
    const panel = useRef(null);
    useEffect(() => {
        const opener = document.activeElement, previous = document.body.style.overflow;
        document.body.style.overflow = "hidden";
        panel.current?.querySelector("input")?.focus();
        function key(event) {
            if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                onClose();
            }
            if (event.key !== "Tab")
                return;
            const elements = Array.from(panel.current?.querySelectorAll('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href]') ?? []);
            const first = elements[0], last = elements.at(-1);
            if (event.shiftKey && document.activeElement === first) {
                event.preventDefault();
                last?.focus();
            }
            else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first?.focus();
            }
            event.stopPropagation();
        }
        document.addEventListener("keydown", key, true);
        return () => { document.body.style.overflow = previous; document.removeEventListener("keydown", key, true); opener?.focus(); };
    }, [onClose]);
    function save() {
        const externalLinks = links.map(({ label, url }) => ({ label: label.trim(), url: url.trim() }));
        if (!title.trim()) {
            setError("Enter a task name.");
            return;
        }
        if (!validTaskLinks(externalLinks)) {
            setError("Give each link a label and a complete http or https URL, without sign-in credentials.");
            return;
        }
        if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
            setError("Choose a valid due date.");
            return;
        }
        const patch = { title: title.trim(), instructions: instructions.trim(), ownerId: owner || null, externalLinks, ...(date !== originalDate.current ? { clubDeadlineOverride: date || null } : {}) };
        const accepted = tryDispatch({ type: "updateNode", id: node.id, patch, expectedTask: base.current });
        const saved = getState().nodes.find(n => n.id === node.id);
        if (!accepted || saved?.title !== patch.title || saved.instructions !== patch.instructions || saved.ownerId !== patch.ownerId || JSON.stringify(saved.externalLinks) !== JSON.stringify(externalLinks)) {
            setError(saveFailedText(saveProblem(), "Changes not saved. Try again."));
            return;
        }
        onClose();
    }
    return createPortal(_jsx("div", { className: "task-edit-backdrop", children: _jsxs("div", { className: "task-edit-panel", role: "dialog", "aria-modal": "true", "aria-labelledby": "edit-task-heading", ref: panel, "data-testid": "task-edit", children: [_jsxs("header", { children: [_jsx("h2", { id: "edit-task-heading", children: "Edit task" }), _jsx("button", { type: "button", className: "btn btn-quiet", "aria-label": "Close task editor", onClick: onClose, children: "\u00D7" })] }), _jsxs("form", { onSubmit: e => { e.preventDefault(); save(); }, children: [_jsxs("div", { className: "task-edit-fields", children: [_jsxs("label", { children: ["Task name", _jsx("input", { value: title, maxLength: 100, required: true, onChange: e => setTitle(e.target.value) })] }), _jsxs("label", { children: ["Task instructions", _jsx("textarea", { "aria-label": "Task instructions", value: instructions, maxLength: 1200, rows: 4, onChange: e => setInstructions(e.target.value) })] }), _jsxs("div", { className: "task-edit-pair", children: [_jsxs("label", { children: ["Due", _jsx("input", { type: "date", value: date, "data-testid": "due-input", onChange: e => setDate(e.target.value) })] }), _jsxs("label", { children: ["Owner", _jsxs("select", { value: owner, "data-testid": "owner-select", onChange: e => setOwner(e.target.value), children: [_jsx("option", { value: "", children: "No owner" }), officers(state).map(p => _jsx("option", { value: p.id, children: p.name }, p.id)), owner && !officers(state).some(p => p.id === owner) && _jsx("option", { value: owner, disabled: true, children: state.people.find(p => p.id === owner)?.name ?? "Former teammate" })] })] })] }), _jsxs("fieldset", { className: "task-link-editor", children: [_jsx("legend", { children: "External links" }), links.map((link, index) => _jsxs("div", { className: "task-link-row", children: [_jsxs("label", { children: [_jsxs("span", { className: "sr-only", children: ["Link ", index + 1, " label"] }), _jsx("input", { value: link.label, maxLength: 100, placeholder: "Label", onChange: e => setLinks(links.map(x => x.key === link.key ? { ...x, label: e.target.value } : x)) })] }), _jsxs("label", { children: [_jsxs("span", { className: "sr-only", children: ["Link ", index + 1, " URL"] }), _jsx("input", { type: "url", value: link.url, maxLength: 2048, placeholder: "https://\u2026", onChange: e => setLinks(links.map(x => x.key === link.key ? { ...x, url: e.target.value } : x)) })] }), _jsx("button", { type: "button", className: "btn btn-quiet small", "aria-label": `Remove link ${index + 1}`, onClick: () => setLinks(links.filter(x => x.key !== link.key)), children: "\u00D7" })] }, link.key)), _jsx("button", { type: "button", className: "btn small", disabled: links.length >= 8, onClick: () => setLinks([...links, { key: crypto.randomUUID(), label: "", url: "" }]), children: "+ Add link" })] }), error && _jsx("p", { role: "alert", className: "small late-text", children: error })] }), _jsxs("footer", { children: [_jsx("button", { type: "button", className: "btn", onClick: onClose, children: "Cancel" }), _jsx("button", { type: "submit", className: "btn btn-primary", children: "Save changes" })] })] })] }) }), document.body);
}
