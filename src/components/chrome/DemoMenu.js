import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef, useState } from "react";
import { NavLink } from "react-router-dom";
import { useStore, useViewer } from "../../data/store";
import { getHealth } from "../../lib/api";
import { fmtLong } from "../../lib/dates";
import { currentTask, routeOf, STUDY_TASKS, taskMarks } from "../../lib/uiLog";
import { useBts } from "../Bts";
import { viewAsPeople, viewerRole } from "./viewAs";
/** Everything about the demo itself lives behind one small pill: whose view this is, the AI switch, the clock and the study tasks (I12). */
export function DemoMenu({ onReset }) {
    const { state, dispatch, reset, getLog, logUi } = useStore();
    const { canNudge } = useViewer();
    const [open, setOpen] = useState(false);
    // Study task markers (Phase 3, `ui.task`): which task is running comes from the log itself, so a reload keeps it.
    const [task, setTask] = useState(() => currentTask(getLog())?.task ?? null);
    const pill = useRef(null);
    const mark = (start) => {
        taskMarks(getLog(), start, Date.now(), routeOf(window.location.hash).path).forEach(logUi);
        setTask(currentTask(getLog())?.task ?? null);
        setOpen(false);
        pill.current?.focus(); // the menu closes; keyboard focus goes back to the pill, not to the page top
    };
    const [health, setHealth] = useState(null);
    // Reset wipes everything and sits next to the clock buttons, so it asks once. Not confirm():
    // a native dialog is blocked in Playwright and on some phone browsers.
    const [armed, setArmed] = useState(false);
    const ref = useRef(null);
    useEffect(() => { getHealth().then(setHealth); }, []);
    useEffect(() => {
        if (!armed)
            return;
        const t = setTimeout(() => setArmed(false), 3000);
        return () => clearTimeout(t);
    }, [armed]);
    useEffect(() => { if (!open)
        setArmed(false); }, [open]);
    useEffect(() => {
        if (!open)
            return;
        const off = (e) => { if (!ref.current?.contains(e.target))
            setOpen(false); };
        const esc = (e) => { if (e.key === "Escape") {
            setOpen(false);
            pill.current?.focus();
        } };
        document.addEventListener("mousedown", off);
        window.addEventListener("keydown", esc);
        return () => { document.removeEventListener("mousedown", off); window.removeEventListener("keydown", esc); };
    }, [open]);
    const bts = useBts();
    // Picking a person or flipping AI closes the menu and puts focus back on the pill, as the old phone "⋯" panel did.
    const done = () => { setOpen(false); pill.current?.focus(); };
    const aiNote = health?.configured ? `AI answers come live from ${health.provider}${health.model ? ` (${health.model})` : ""}.` : "AI answers are simulated.";
    return _jsxs("div", { className: "menu-wrap", ref: ref, children: [_jsxs("button", { type: "button", ref: pill, className: "demo-pill", "aria-expanded": open, onClick: () => setOpen(!open), "data-testid": "demo-menu", children: ["Demo \u00B7 ", _jsx("span", { "data-testid": "demo-date", children: fmtLong(state.today) }), task !== null && _jsxs("span", { className: "demo-task", "data-testid": "demo-task", children: [" \u00B7 Task ", task] })] }), _jsxs("div", { className: "menu", hidden: !open, role: "group", "aria-label": "Demo controls", children: [_jsx("p", { className: "more-org", children: state.org.name }), _jsxs("label", { className: "field-inline view-as", children: [_jsx("span", { children: "View as" }), _jsx("select", { value: state.viewerId, onChange: e => { dispatch({ type: "setViewer", viewerId: e.target.value }); done(); }, "data-testid": "view-as", children: viewAsPeople(state).map(p => _jsxs("option", { value: p.id, children: [p.name, " \u00B7 ", viewerRole(state, p)] }, p.id)) })] }), _jsxs("label", { className: "switch", children: [_jsx("input", { type: "checkbox", checked: state.aiEnabled, onChange: e => { dispatch({ type: "setAi", enabled: e.target.checked }); done(); } }), "AI features"] }), _jsxs("p", { className: "small muted", "data-testid": "ai-status", children: ["Fictional club and example data. ", aiNote, " Nothing is sent from this page."] }), _jsxs("div", { className: "menu-row study-tasks", role: "group", "aria-label": "Study tasks", "data-ui-log": "skip", "data-testid": "study-tasks", children: [_jsx("span", { className: "small", children: "Study task" }), STUDY_TASKS.map(n => _jsx("button", { type: "button", className: "btn small", "aria-label": `Start task ${n}`, "aria-pressed": task === n, "data-testid": `task-start-${n}`, onClick: () => mark(n), children: n }, n)), _jsx("button", { type: "button", className: "btn small", "aria-label": "Task done", disabled: task === null, "data-testid": "task-done", onClick: () => mark(null), children: "Done" })] }), canNudge && _jsxs("div", { className: "menu-row", children: [_jsx("span", { className: "small", children: "Demo clock" }), [1, 3, 10].map(days => _jsxs("button", { type: "button", className: "btn small", "data-testid": `clock-${days}`, onClick: () => dispatch({ type: "advanceClock", days }), children: ["+", days, " day", days > 1 ? "s" : ""] }, days))] }), canNudge && _jsxs("div", { className: "menu-row", role: "group", "aria-label": "Onboarding", children: [_jsx(NavLink, { className: "btn small", to: "/welcome/start", onClick: () => setOpen(false), children: "Replay walkthrough" }), _jsx(NavLink, { className: "btn small", to: "/welcome/test/president", "data-testid": "test-onboarding-president", onClick: () => setOpen(false), children: "Test Onboarding Page President" }), _jsx(NavLink, { className: "btn small", to: "/welcome/test/invite", "data-testid": "test-onboarding-invite", onClick: () => setOpen(false), children: "Test Onboarding Page Invite" })] }), _jsx("div", { className: "menu-row", children: _jsxs("label", { className: "switch", children: [_jsx("input", { type: "checkbox", checked: bts.on, onChange: e => bts.setOn(e.target.checked), "data-testid": "bts-toggle" }), "Behind the scenes"] }) }), _jsx("button", { type: "button", className: `btn small ${armed ? "btn-primary" : ""}`, "data-testid": "reset-demo", onClick: () => {
                            if (!armed) {
                                setArmed(true);
                                return;
                            }
                            setArmed(false);
                            reset();
                            try {
                                window.localStorage.removeItem("platypus.v1.chat");
                            }
                            catch { /* storage unavailable */ }
                            window.dispatchEvent(new Event("platypus:reset"));
                            setOpen(false);
                            onReset();
                        }, children: armed ? "Click again to reset" : "Reset demo" }), armed && _jsx("p", { className: "small muted", role: "status", children: "This clears every task, note and reminder in the demo." })] })] });
}
