import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useState } from "react";
import { useStore } from "../../data/store";
import { playbookRights, playbookSettings } from "../../data/playbook";
import { MANAGER_WHO, playbookDispatch } from "../playbook/shared";
import "../../styles/pb-01-playbook.css";
/*
 * Settings › Playbook (design A, Juanxi 2026-12-02): the club chooses who manages club rules and whether officers edit their own
 * tips. The president and VP see it; only the president changes it (the model enforces both). A change saves at once, with one
 * Undo step, like the other Settings sections. Loaded on demand with Settings.
 */
const MANAGERS = [
    { id: "president", label: "President only", hint: "The VP can still add tips and delete or merge questions" },
    { id: "lead", label: "President and VP", hint: "Recommended · default" },
    { id: "officers", label: "Every current officer", hint: "Every officer can change what the club always does" },
];
export default function PlaybookSettings() {
    const { state, dispatch } = useStore();
    const now = playbookSettings(state);
    const locked = !playbookRights(state).president;
    const [undo, setUndo] = useState(null);
    const change = (patch) => {
        setUndo(now);
        dispatch(playbookDispatch({ kind: "setSettings", ...patch }));
    };
    return _jsxs("section", { className: "form-stack pb-settings", "data-testid": "playbook-settings", children: [_jsx("h2", { children: "Playbook" }), _jsx("p", { className: "small muted", children: "Who can change answers in your club's Playbook. Changes save right away." }), locked && _jsx("p", { className: "small muted", "data-testid": "playbook-settings-locked", children: "Only the president can change these. You can see them." }), _jsxs("fieldset", { disabled: locked, "data-testid": "playbook-managers", children: [_jsx("legend", { children: "Who manages club rules?" }), _jsx("p", { className: "small muted", children: "They add, edit and delete club rules, delete any tip and get the reports." }), _jsx("div", { className: "pb-opts", children: MANAGERS.map(m => _jsxs("label", { children: [_jsx("input", { type: "radio", name: "playbook-managers", value: m.id, checked: now.managers === m.id, onChange: () => change({ managers: m.id }) }), _jsxs("span", { children: [m.label, _jsx("small", { children: m.hint })] })] }, m.id)) })] }), _jsxs("fieldset", { disabled: locked, children: [_jsx("legend", { children: "Tips" }), _jsx("div", { className: "pb-opts", children: _jsxs("label", { children: [_jsx("input", { type: "checkbox", "data-testid": "playbook-own-tips", checked: now.ownTips, onChange: e => change({ ownTips: e.target.checked }) }), _jsxs("span", { children: ["Officers can edit their own tips", _jsxs("small", { children: ["Off: only ", MANAGER_WHO[now.managers], " can edit tips."] })] })] }) })] }), _jsxs("div", { className: "pb-fixed", children: [_jsx("p", { className: "small muted", children: "Always the same" }), _jsxs("dl", { children: [_jsx("dt", { children: "School rules" }), _jsx("dd", { children: "Nobody in the club edits them. Officers report mistakes to the Platypus team." }), _jsx("dt", { children: "Former officers" }), _jsx("dd", { children: "Read only." }), _jsx("dt", { children: "This page" }), _jsx("dd", { children: "Only the president can change it." })] })] }), undo && _jsxs("p", { role: "status", className: "save-status ok", children: ["Saved", _jsx("button", { type: "button", className: "link", onClick: () => { dispatch(playbookDispatch({ kind: "setSettings", ...undo })); setUndo(null); }, children: "Undo" })] })] });
}
