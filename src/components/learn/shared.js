import { jsx as _jsx } from "react/jsx-runtime";
/**
 * "3/8" as one text node: the page word counter joins text nodes with spaces, so `{done}/{total}` in JSX would count
 * as two words instead of one.
 */
export const fraction = (done, total) => `${done}/${total}`;
/** A thin progress bar. It carries no words of its own; its meaning is in the aria-label. */
export function Bar({ value, max, label }) {
    const p = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
    return _jsx("span", { className: `lp-bar${max > 0 && value >= max ? " full" : ""}`, role: "img", "aria-label": label, style: { "--lp-p": String(p) }, children: _jsx("span", {}) });
}
