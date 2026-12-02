import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { onboardingCopy } from "../copy";
/**
 * The walkthrough's progress. Founder steps carry a section (ob-7): three labelled stages, Club, Team and Invite, joined by bars that fill as
 * the president moves through each stage's screens. The member preview keeps the product's chain of connected dots: the line to a finished
 * step grows in, skipped steps are hollow and dashed.
 */
export function ProgressChain({ steps, index, skipped }) {
    if (steps.some(s => s.section))
        return _jsx(SectionChain, { steps: steps, index: index });
    return _jsx("ol", { className: "ob-chain", "aria-label": onboardingCopy.progress, children: steps.map((s, i) => {
            const state = i === index ? "now" : skipped.includes(s.id) ? "skipped" : i < index ? "done" : "todo";
            return _jsxs("li", { className: `ob-dot is-${state}`, "aria-current": i === index ? "step" : undefined, children: [_jsx("span", { className: "ob-dot-mark", "aria-hidden": "true" }), _jsxs("span", { className: "sr-only", children: [s.label, state === "skipped" ? ", skipped" : state === "done" ? ", done" : "", s.optional && state === "todo" ? ", optional" : ""] })] }, s.id);
        }) });
}
const SECTIONS = ["club", "team", "invite"];
function SectionChain({ steps, index }) {
    return _jsx("ol", { className: "ob7-chain", "aria-label": onboardingCopy.progress, children: SECTIONS.map((section, n) => {
            const own = steps.map((s, i) => s.section === section ? i : -1).filter(i => i >= 0);
            const first = own[0] ?? 0, last = own[own.length - 1] ?? 0;
            const state = index > last ? "done" : index >= first ? "now" : "todo";
            // The bar after a stage fills by the share of its screens already reached; it is full once the stage is done.
            const fill = state === "done" ? 1 : state === "now" ? (index - first + 1) / (own.length + 1) : 0;
            return _jsxs("li", { className: `ob7-stage is-${state}`, "aria-current": state === "now" ? "step" : undefined, children: [_jsx("span", { className: "ob7-stage-dot", "aria-hidden": "true", children: state === "done" ? "✓" : n + 1 }), _jsxs("span", { className: "ob7-stage-name", children: [onboardingCopy.sections[section], _jsx("span", { className: "sr-only", children: state === "done" ? ", done" : "" })] }), n < SECTIONS.length - 1 && _jsx("span", { className: "ob7-stage-bar", "aria-hidden": "true", children: _jsx("i", { style: { "--ob7-fill": fill } }) })] }, section);
        }) });
}
