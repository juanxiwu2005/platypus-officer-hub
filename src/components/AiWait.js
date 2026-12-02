import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { AI_WAIT_MS, aiBudgetMs } from "../lib/api";
/** After this many seconds the wait card adds how long a complex question can take. */
export const AI_WAIT_SLOW_S = 10;
/**
 * FB-1: a visible wait for one AI request (docs/feedback-fix/PLAN.md 3.3). A spinner, "Thinking… 12 s" counting up every
 * second, and a button that stops waiting at once (Stop in Ask, Skip AI line in the reminder composer). After 10 s it adds
 * "Complex questions can take up to N s.", N being the server's budget from /api/health (30 s while unknown).
 * Screen readers hear one sentence when it appears; the counter and the later line are hidden from them, so nothing is
 * announced every second. Reusable: the constitution reader, handbook draft and "Plan it" can use it next.
 */
export function AiWait({ onStop, stopLabel = "Stop", stopTestId, label = "Thinking…", testId = "ai-wait" }) {
    const [seconds, setSeconds] = useState(0);
    useEffect(() => {
        const started = Date.now();
        const timer = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
        return () => clearInterval(timer);
    }, []);
    const upTo = Math.round((aiBudgetMs() ?? AI_WAIT_MS) / 1000);
    return _jsxs("div", { className: "ai-wait fb-ai-wait", "data-testid": testId, children: [_jsx("span", { className: "spin", "aria-hidden": "true" }), _jsxs("span", { className: "fb-ai-wait-text", children: [_jsx("span", { className: "sr-only", role: "status", children: `Platypus is thinking. This can take up to ${upTo} seconds. You can ${stopLabel.toLowerCase()} at any time.` }), _jsxs("b", { "aria-hidden": "true", children: [label, " ", _jsxs("span", { className: "fb-ai-wait-time", "data-testid": "ai-wait-seconds", children: [seconds, " s"] })] }), seconds >= AI_WAIT_SLOW_S && _jsxs("small", { "aria-hidden": "true", "data-testid": "ai-wait-slow", children: ["Complex questions can take up to ", upTo, " s."] })] }), _jsx("button", { type: "button", className: "btn small", onClick: onStop, "data-testid": stopTestId, children: stopLabel })] });
}
