import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useState } from "react";
import { APPEARANCES, APPEARANCE_LABELS, applyAppearance, readAppearance, saveAppearance } from "../../lib/appearance";
/**
 * Settings → My preferences → Appearance: Follow system (default), Always light, Always dark.
 * A choice applies at once and is kept in this browser only (docs/DESIGN_TOKENS.md section 14). Radios, like the other
 * one-of-several choices in Settings.
 */
export function AppearanceSetting() {
    const [value, setValue] = useState(() => readAppearance());
    const [kept, setKept] = useState(true);
    const choose = (next) => { setValue(next); applyAppearance(next); setKept(saveAppearance(next)); };
    return _jsxs("fieldset", { "data-testid": "settings-appearance", children: [_jsx("legend", { className: "small muted", children: "Appearance" }), APPEARANCES.map(a => _jsxs("label", { className: "check-label", children: [_jsx("input", { type: "radio", name: "appearance", value: a, checked: value === a, onChange: () => choose(a) }), APPEARANCE_LABELS[a]] }, a)), !kept && _jsx("p", { role: "status", className: "save-status err", children: "This browser could not save it; it lasts until you reload." })] });
}
