import { jsx as _jsx } from "react/jsx-runtime";
import { lazy, Suspense } from "react";
const ReminderComposer = lazy(() => import("../reminders/ReminderComposer"));
/** Mail preparation is rule-only and loaded when a person opens a reminder. */
export function NudgeComposer(props) {
    return _jsx(Suspense, { fallback: _jsx("p", { role: "status", children: "Preparing your reminder\u2026" }), children: _jsx(ReminderComposer, { ...props }) });
}
