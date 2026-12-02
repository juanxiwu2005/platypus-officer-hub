import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
/*
 * The Settings section contract (Settings overhaul ⑤B, docs/feedback-fix/SETTINGS_OVERHAUL_PLAN.md, "Section contract").
 * Every tab renders one SettingsSection: one card, one heading named like the nav item, the section's actions and its one save line
 * on the right, an optional one-line intro, and the same read-only line everywhere. The wave 2 shell agent owns the styling; the props
 * below are the contract other files build on.
 */
export function SaveLine({ status }) {
    if (status.kind === "idle")
        return null;
    if (status.kind === "pending")
        return _jsx("p", { role: "status", className: "save-line", children: "Saving\u2026" });
    if (status.kind === "saved")
        return _jsxs("p", { role: "status", className: "save-line ok", children: ["Saved", _jsx("button", { type: "button", className: "link", onClick: status.undo, children: "Undo" })] });
    if (status.kind === "refused")
        return _jsx("p", { role: "status", className: "save-line err", children: status.message });
    return _jsxs("p", { role: "status", className: "save-line err", children: [status.message, _jsx("button", { type: "button", className: "link", onClick: status.retry, children: "Retry" })] });
}
export function SettingsSection({ title, intro, actions, status, readOnly, children, testId }) {
    return _jsxs("section", { className: "card st-section", "data-testid": testId, "aria-label": title, children: [_jsxs("header", { className: "st-head", children: [_jsx("h2", { children: title }), _jsxs("div", { className: "st-head-side", children: [actions, status && _jsx(SaveLine, { status: status })] })] }), intro && _jsx("p", { className: "small muted st-intro", children: intro }), readOnly && _jsx("p", { className: "st-readonly", "data-testid": "settings-read-only", children: readOnly }), _jsx("fieldset", { className: "st-body", disabled: !!readOnly, children: children })] });
}
/** Pick one, as option cards with an optional one-line hint each (reminder mode, event creators, appearance, Playbook managers). */
export function OptionCards({ legend, name, value, options, onChange, disabled, testId }) {
    return _jsxs("fieldset", { className: "st-options", disabled: disabled, "data-testid": testId, children: [_jsx("legend", { children: legend }), options.map(o => _jsxs("label", { className: "st-option", children: [_jsx("input", { type: "radio", name: name, value: o.value, checked: value === o.value, onChange: () => onChange(o.value), "data-testid": o.testId }), _jsxs("span", { children: [o.label, o.hint && _jsx("small", { children: o.hint })] })] }, o.value))] });
}
