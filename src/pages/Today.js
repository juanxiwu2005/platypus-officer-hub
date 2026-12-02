import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { useStore, useViewer } from "../data/store";
import { PageHead } from "../components/Page";
import { Bts, BtsRow } from "../components/Bts";
import { useRail } from "../components/rail/RailContext";
import { digestCentre, PERSON_PARAM, reminderCentre, sendAllFeedback } from "../reminders/centre";
import { sendReminderDigests } from "../reminders/digest";
import { loadedDraftModule, useSendAllBlocker } from "../reminders/draftLoader";
import { draftTitleOf } from "../reminders/draftLinks";
import { bands, boardItems } from "../reminders/board";
import { useSeen } from "../reminders/seen";
import { TrafficBoard } from "../reminders/TrafficBoard";
import { REMINDER_MODE_COPY } from "../data/reminderMode";
import { YourReminders } from "../reminders/YourReminders";
import { WeeklyLine } from "../components/cheers/WeeklyLine";
import { HandoverHomeEntry } from "./handover/HandoverHomeEntry";
import "../reminders/centre.css";
import "../reminders/digest-centre.css";
export default function Today() {
    const { state } = useStore();
    const { canNudge } = useViewer();
    const q = useMemo(() => reminderCentre(state), [state]);
    return _jsxs(_Fragment, { children: [_jsx(PageHead, { path: "/" }), _jsx(HandoverHomeEntry, {}), canNudge ? _jsx(ReminderCentre, { q: q }) : _jsx(YourReminders, { q: q })] });
}
/**
 * Traffic-light board (Juanxi approved z1 v4, 2026-12-02): three lights, all collapsed until pressed. Red "Needs you now"
 * (emails to approve or send, tasks with no owner, tasks behind schedule, reminders that need a fix), amber "Keep an eye on"
 * (waiting or stuck) and green "Platypus is on it" (today's emails). A tile opens its Details in the right rail
 * (BoardItemDetail): one email or one task, its one or two actions, and its history. The sending mode is still chosen
 * only in Settings; the page names the current one. Send N emails keeps the one-email-per-person batch (concept F).
 */
function ReminderCentre({ q }) {
    const { state, tryDispatch, getState, persistenceFailed, automaticReminders, exportData } = useStore();
    const rail = useRail();
    const dc = useMemo(() => digestCentre(state, q), [state, q]);
    const seen = useSeen();
    const items = useMemo(() => boardItems(state, q, dc, seen), [state, q, dc, seen]);
    const lights = useMemo(() => bands(state, q, dc, items, seen), [state, q, dc, items, seen]);
    const draftBlocker = useSendAllBlocker(dc.groups, state.today);
    const [busy, setBusy] = useState(false);
    const [feedback, setFeedback] = useState("");
    const summary = useRef(null);
    const statusId = useId();
    const alive = useRef(true);
    useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
    // History → Follow up (`?person=`): open that person's email in Details, then drop the parameter so a reload does not reopen it.
    const [params, setParams] = useSearchParams();
    const location = useLocation();
    const wanted = params.get(PERSON_PARAM);
    useEffect(() => {
        if (!wanted)
            return;
        const target = items.find(x => x.recipientId === wanted && x.band === "red") ?? items.find(x => x.recipientId === wanted);
        if (target)
            rail.show({ kind: "reminderItem", id: target.id });
        setParams(p => { p.delete(PERSON_PARAM); return p; }, { replace: true });
    }, [wanted, location.key, setParams]);
    const sendAll = async () => {
        if (busy || persistenceFailed || !dc.groups.length)
            return;
        const earlier = dc.people.filter(p => p.sent && !p.group).length;
        // R-S0: Send all is disabled while a draft cannot go out (sendBlocker); this click-time check is only a guard.
        const stop = loadedDraftModule()?.sendAllBlocker(dc.groups, state.today);
        if (stop) {
            setFeedback(stop);
            return;
        }
        setBusy(true);
        setFeedback("");
        // Each person's current draft is resolved against the email just prepared for them, never against an older one.
        const resolve = (prepared) => loadedDraftModule()?.resolveDrafts(prepared, draftTitleOf(getState())) ?? { edits: {}, blocker: null };
        try {
            const result = await sendReminderDigests({ getState, tryDispatch }, dc.groups.map(g => g.id), window.location.origin, "platypus", () => alive.current, resolve);
            loadedDraftModule()?.dropDrafts(result.recordedGroupIds);
            if (alive.current)
                setFeedback(sendAllFeedback(result.recordedGroupIds.length, earlier, result.error));
        }
        catch {
            if (alive.current)
                setFeedback("These emails were not sent. Please try again.");
        }
        finally {
            if (alive.current) {
                setBusy(false);
                summary.current?.focus();
            } // Send all may disappear: focus never falls to the page body
        }
    };
    const ready = q.runtimeState === "active";
    const n = dc.groups.length;
    const history = q.sent.length + q.replies.length + q.noReply.length > 0;
    const auto = q.mode === "auto_email";
    const notSent = auto && automaticReminders.error ? dc.people.filter(p => p.group).map(p => p.name) : [];
    // R-S0 §4: Send all is disabled while a draft has a missing link, a limit or an edit waiting for review, and says why here.
    const sendBlocker = q.mode === "review_then_auto" && n > 0 && !busy ? draftBlocker : null;
    const said = feedback && feedback !== sendBlocker ? [feedback, sendBlocker].filter(Boolean).join(" ") : sendBlocker ?? feedback;
    const status = _jsx("p", { role: "status", id: statusId, className: "dg-top-note dg-feedback", "data-testid": "rq-feedback", children: automaticReminders.busy ? "Preparing automatic reminders…" : said });
    // With no sending mode chosen, the next step is to choose one; it only navigates, so saving failures do not block it.
    const action = !ready ? null
        : q.mode === null ? _jsx(Link, { to: "/settings?reminders=1", className: "btn btn-primary small", "data-testid": "choose-mode", children: "Choose how reminders go out" })
            : q.mode === "review_then_auto" && n > 0 ? _jsx("button", { type: "button", className: "btn btn-primary small", "data-testid": "send-all-digests", disabled: busy || persistenceFailed || !!sendBlocker, "aria-describedby": sendBlocker ? statusId : undefined, onClick: sendAll, children: busy ? "Sending…" : `Send ${n} email${n === 1 ? "" : "s"}` })
                : null;
    const selected = rail.open && rail.tab === "details" && rail.detail?.kind === "reminderItem" ? rail.detail.id : null;
    return _jsxs("div", { className: "rq dg tb", "data-testid": "reminder-centre", "data-mode": q.mode ?? "none", "data-busy": busy || automaticReminders.busy, children: [_jsx(BtsRow, { children: _jsx(Bts, { label: "Rule engine", children: "Checks use each task's Start by and Due dates; a final check is 3 days overdue. One email per person per day." }) }), q.runtimeState === "invalid" && _jsxs("section", { className: "card rc-plan", "data-testid": "reminder-plan-status", "aria-label": "Reminder plan", children: [_jsx("h2", { children: "Reminder plan needs review" }), _jsx("p", { children: "The saved reminder plan can't be read, so no reminders run. It is kept unchanged for recovery." }), _jsx("button", { type: "button", className: "btn small", onClick: exportData, children: "Download saved data" }), status] }), q.runtimeState === "legacy" && _jsxs("section", { className: "card rc-plan", "data-testid": "reminder-plan-status", "aria-label": "Reminder plan", children: [_jsx("h2", { children: "Reminders are paused" }), _jsx("p", { children: "This saved data still uses an older reminder plan. Reloading updates it and keeps all history." }), _jsx("button", { type: "button", className: "btn small", onClick: () => window.location.reload(), children: "Reload" }), status] }), automaticReminders.error && _jsxs("div", { className: "rc-save-error", role: "alert", children: [_jsx("p", { children: automaticReminders.error }), _jsx("button", { type: "button", className: "btn small", disabled: automaticReminders.busy, onClick: automaticReminders.retry, children: "Retry automatic reminders" })] }), persistenceFailed && _jsx("p", { role: "alert", className: "rq-note", children: "Can't save in this browser." }), _jsx(WeeklyLine, {}), ready && _jsxs(_Fragment, { children: [_jsxs("p", { className: "tb-mode small muted", "data-testid": "rq-mode", children: [q.mode ? _jsxs(_Fragment, { children: ["Emails: ", REMINDER_MODE_COPY.options[q.mode].title, ". "] }) : null, _jsx(Link, { to: "/settings?reminders=1", children: q.mode ? "Change" : "Choose how they go out" })] }), _jsx(TrafficBoard, { bands: lights, seen: seen, selected: selected, onPick: id => { setFeedback(""); rail.show({ kind: "reminderItem", id }); }, action: action, summaryRef: summary }), notSent.length > 0 && _jsxs("p", { className: "dg-top-note", "data-testid": "rq-auto-failed", children: ["Not sent: ", notSent.join(", ")] }), status] }), history && _jsx("p", { className: "dg-history-link", "data-testid": "rq-history", children: _jsx("button", { type: "button", className: "btn btn-quiet small", "data-testid": "open-history", onClick: () => rail.show({ kind: "reminderHistory" }), children: "History" }) })] });
}
