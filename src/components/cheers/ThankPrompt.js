import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useStore } from "../../data/store";
import { thankPromptFor } from "../../data/cheerViews";
import { firstName, fullName, openGiveCheer } from "./shared";
import "../../styles/ch-01-cheers.css";
/** F4 (R1): on a finished task, "Priya finished this. Say thanks?" for anyone who may send but is not the owner. */
export function ThankPrompt({ nodeId }) {
    const { state } = useStore();
    const prompt = thankPromptFor(state, state.viewerId, nodeId);
    if (!prompt)
        return null;
    return _jsxs("div", { className: "ch-banner", "data-testid": "thank-prompt", children: [_jsx("span", { className: "ch-banner-icon", "aria-hidden": "true", children: "\uD83D\uDE4C" }), _jsxs("div", { className: "ch-banner-text", children: [_jsxs("b", { children: [firstName(fullName(state, prompt.ownerId)), " finished this."] }), _jsx("span", { className: "small muted", children: "Say thanks?" })] }), _jsx("button", { type: "button", className: "btn btn-primary small", "data-testid": "thank-prompt-give", onClick: () => openGiveCheer({ toIds: [prompt.ownerId], nodeId }), children: "Give points" })] });
}
