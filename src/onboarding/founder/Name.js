import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { onboardingCopy } from "../copy";
import { useOnboardingDraft } from "../draft";
import { SetupScreen } from "./setup/Screen";
const text = onboardingCopy.founder.name;
const MAX_NAME = 80;
/** Founder screen 1 (ob-7): the club's name, alone on the screen. Continue (or Enter) needs a name. */
export function Name() {
    const { draft, update } = useOnboardingDraft();
    const name = draft.club.name;
    return _jsx(SetupScreen, { id: "ob-name", title: text.title, canNext: name.trim().length > 0, enterHint: true, children: _jsxs("label", { className: "ob7-field", children: [_jsx("span", { className: "sr-only", children: text.field }), _jsx("input", { className: "ob7-big", value: name, maxLength: MAX_NAME, required: true, autoComplete: "off", autoFocus: true, placeholder: text.example, "aria-label": text.field, onChange: event => update(d => ({ ...d, club: { ...d.club, name: event.target.value } })) })] }) });
}
