import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef, useState } from "react";
import { EVENT_CHECKLIST } from "../../data/eventChecklist";
import { isolateDialog, trapTabKey } from "../../lib/focus";
import "./workflow-branch.css";
export function WorkflowBranchDialog({ roles, onAdd, onClose }) {
    const box = useRef(null);
    const [title, setTitle] = useState("");
    const [side, setSide] = useState("before_event");
    const [conditions, setConditions] = useState([]);
    const [roleId, setRoleId] = useState(() => roles.find(role => role.fn === "programs")?.id ?? roles.find(role => role.fn !== "advisor")?.id ?? "");
    const [firstStepTitle, setFirstStepTitle] = useState("");
    const [error, setError] = useState(null);
    const close = useRef(onClose);
    useEffect(() => { close.current = onClose; }, [onClose]);
    const toggleCondition = (condition, checked) => setConditions(previous => {
        if (!checked)
            return previous.filter(value => value !== condition);
        return previous.includes(condition) ? previous : [...previous, condition];
    });
    useEffect(() => {
        const dialog = box.current;
        if (!dialog)
            return;
        const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        const restore = isolateDialog(dialog);
        dialog.querySelector("input")?.focus();
        const keys = (event) => {
            trapTabKey(event, dialog);
            if (event.key === "Escape" && !event.defaultPrevented) {
                event.preventDefault();
                event.stopPropagation();
                close.current();
            }
        };
        document.addEventListener("keydown", keys);
        return () => { document.removeEventListener("keydown", keys); restore(); if (opener?.isConnected)
            opener.focus(); };
    }, []);
    const submit = (event) => {
        event.preventDefault();
        if (!title.trim() || !firstStepTitle.trim()) {
            setError("Name the branch and its first task.");
            return;
        }
        setError(onAdd({ title: title.trim(), side, conditions: [...conditions], defaultRoleId: roleId || null, firstStepTitle: firstStepTitle.trim() }));
    };
    return _jsx("div", { className: "workflow-branch-backdrop", onClick: e => { if (e.currentTarget === e.target)
            onClose(); }, children: _jsx("div", { className: "workflow-branch-dialog card", ref: box, role: "dialog", "aria-modal": "true", "aria-labelledby": "workflow-branch-title", children: _jsxs("form", { className: "form-stack", onSubmit: submit, children: [_jsx("h3", { id: "workflow-branch-title", children: "Add branch" }), _jsxs("label", { children: ["Branch name", _jsx("input", { value: title, maxLength: 80, onChange: e => setTitle(e.target.value), required: true })] }), _jsxs("label", { children: ["When", _jsxs("select", { value: side, onChange: e => setSide(e.target.value), children: [_jsx("option", { value: "before_event", children: "Before event" }), _jsx("option", { value: "after_event", children: "After event" })] })] }), _jsxs("fieldset", { className: "workflow-branch-conditions", "aria-describedby": "workflow-branch-conditions-description", children: [_jsx("legend", { children: "Include this branch when" }), _jsx("p", { id: "workflow-branch-conditions-description", className: "small muted", children: "Leave all unchecked to include it always." }), _jsx("div", { className: "workflow-branch-conditions-list", children: EVENT_CHECKLIST.map(item => _jsxs("label", { className: "check-label", children: [_jsx("input", { type: "checkbox", checked: conditions.includes(item.key), onChange: event => toggleCondition(item.key, event.target.checked) }), _jsx("span", { children: item.label })] }, item.key)) }), _jsxs("div", { className: "workflow-branch-condition-summary", children: [_jsx("p", { className: "small", role: "status", "aria-live": "polite", children: conditions.length ? `${conditions.length === 1 ? "1 selected item must" : `All ${conditions.length} selected items must`} be checked.` : "Every event" }), conditions.length > 0 && _jsx("button", { type: "button", className: "btn small btn-quiet", onClick: () => setConditions([]), children: "Clear selection" })] })] }), _jsxs("label", { children: ["Default role", _jsxs("select", { value: roleId, onChange: e => setRoleId(e.target.value), children: [!roleId && _jsx("option", { value: "", children: "No matching role" }), roles.filter(role => role.fn !== "advisor").map(role => _jsx("option", { value: role.id, children: role.displayName }, role.id))] })] }), _jsxs("label", { children: ["First task", _jsx("input", { value: firstStepTitle, maxLength: 120, onChange: e => setFirstStepTitle(e.target.value), required: true })] }), error && _jsx("p", { role: "alert", className: "small late-text", children: error }), _jsxs("div", { className: "action-row workflow-branch-actions", children: [_jsx("button", { type: "submit", className: "btn", children: "Add branch" }), _jsx("button", { type: "button", className: "btn btn-quiet", onClick: onClose, children: "Cancel" })] })] }) }) });
}
