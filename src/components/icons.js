import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
/** Line icons (24px grid, stroke = currentColor). */
const P = { fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round" };
const svg = (d) => _jsx("svg", { viewBox: "0 0 24 24", "aria-hidden": "true", ...P, children: d });
/** A one-path icon: the cheapest form in the entry bundle, so new icons use one short path. */
const p = (d) => svg(_jsx("path", { d: d }));
export const Icons = {
    // FB-8: the reminder centre (an alarm clock, so it is not mistaken for the notification bell) and the "More" group.
    reminders: svg(_jsxs(_Fragment, { children: [_jsx("circle", { cx: "12", cy: "13", r: "7" }), _jsx("path", { d: "M12 10v3l2 2M5 4L3 6M19 4l2 2" })] })),
    more: svg(_jsxs(_Fragment, { children: [_jsx("circle", { cx: "5", cy: "12", r: "1.2" }), _jsx("circle", { cx: "12", cy: "12", r: "1.2" }), _jsx("circle", { cx: "19", cy: "12", r: "1.2" })] })),
    today: svg(_jsxs(_Fragment, { children: [_jsx("path", { d: "M3 11l9-7 9 7" }), _jsx("path", { d: "M5 10v10h14V10" })] })),
    events: svg(_jsxs(_Fragment, { children: [_jsx("circle", { cx: "5", cy: "12", r: "2" }), _jsx("circle", { cx: "19", cy: "6", r: "2" }), _jsx("circle", { cx: "19", cy: "18", r: "2" }), _jsx("path", { d: "M7 11l10-4M7 13l10 4" })] })),
    tasks: svg(_jsxs(_Fragment, { children: [_jsx("rect", { x: "4", y: "4", width: "16", height: "16", rx: "3" }), _jsx("path", { d: "M8 12l3 3 5-6" })] })),
    team: svg(_jsxs(_Fragment, { children: [_jsx("circle", { cx: "9", cy: "8", r: "3" }), _jsx("circle", { cx: "17", cy: "9", r: "2.5" }), _jsx("path", { d: "M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M15 20c0-2 1-4 4-4 1.5 0 2 .4 2 .4" })] })),
    funding: svg(_jsxs(_Fragment, { children: [_jsx("rect", { x: "3", y: "6", width: "18", height: "12", rx: "2" }), _jsx("circle", { cx: "12", cy: "12", r: "2.5" }), _jsx("path", { d: "M6 9v.01M18 15v.01" })] })),
    playbook: svg(_jsxs(_Fragment, { children: [_jsx("path", { d: "M5 4h11a3 3 0 013 3v13H8a3 3 0 01-3-3z" }), _jsx("path", { d: "M5 17a3 3 0 013-3h11" }), _jsx("path", { d: "M9 8h6" })] })),
    handoff: svg(_jsxs(_Fragment, { children: [_jsx("path", { d: "M4 12h11" }), _jsx("path", { d: "M11 7l5 5-5 5" }), _jsx("path", { d: "M20 4v16" })] })),
    partners: svg(_jsxs(_Fragment, { children: [_jsx("path", { d: "M8 12l-2 2a2.8 2.8 0 104 4l2-2" }), _jsx("path", { d: "M16 12l2-2a2.8 2.8 0 10-4-4l-2 2" }), _jsx("path", { d: "M9 15l6-6" })] })),
    rules: svg(_jsxs(_Fragment, { children: [_jsx("path", { d: "M6 3h9l3 3v15H6z" }), _jsx("path", { d: "M9 10h6M9 14h6M9 18h4" })] })),
    settings: svg(_jsxs(_Fragment, { children: [_jsx("circle", { cx: "12", cy: "12", r: "3" }), _jsx("path", { d: "M19 12a7 7 0 00-.1-1.2l2-1.5-2-3.4-2.3 1a7 7 0 00-2.1-1.2L14 3h-4l-.5 2.7a7 7 0 00-2.1 1.2l-2.3-1-2 3.4 2 1.5A7 7 0 005 12c0 .4 0 .8.1 1.2l-2 1.5 2 3.4 2.3-1a7 7 0 002.1 1.2L10 21h4l.5-2.7a7 7 0 002.1-1.2l2.3 1 2-3.4-2-1.5c.1-.4.1-.8.1-1.2z" })] })),
    help: svg(_jsxs(_Fragment, { children: [_jsx("circle", { cx: "12", cy: "12", r: "9" }), _jsx("path", { d: "M9.5 9.5a2.5 2.5 0 114 2c-1 .6-1.5 1.2-1.5 2.5M12 17v.01" })] })),
    // The reminder page (2026-11-28): today's emails, Fix first, its problems, and a sent email. Always beside a text label.
    mail: p("M4 5h16v14H4zM4 7l8 6 8-6"),
    alert: p("M12 3l10 18H2zM12 10v4M12 17v.01"),
    wait: p("M6 3h12M6 21h12M7 3l5 9-5 9M17 3l-5 9 5 9"),
    stuck: p("M12 3a9 9 0 110 18 9 9 0 010-18zM6 6l12 12"),
    person: p("M8 7a4 4 0 108 0 4 4 0 00-8 0M4 21a8 8 0 0116 0"),
    check: p("M5 12l5 5 9-10"),
};
export function Logo() {
    return (_jsxs("svg", { viewBox: "0 0 32 32", "aria-hidden": "true", children: [_jsx("rect", { x: "1", y: "1", width: "30", height: "30", rx: "9", fill: "var(--accent)" }), _jsx("path", { d: "M12 24V8h5.5a5 5 0 0 1 0 10H12", fill: "none", stroke: "var(--on-accent)", strokeWidth: "3", strokeLinecap: "round", strokeLinejoin: "round" })] }));
}
