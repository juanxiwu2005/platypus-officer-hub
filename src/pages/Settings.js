import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { TASK_DUE_CHOICES } from "../engine/taskDates";
import { personalBuffer } from "../engine/schedule";
import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useStore, useViewer } from "../data/store";
import { PageHead } from "../components/Page";
import { RoleCard } from "../components/SettingsForms";
import { MyPreferencesForm } from "../components/settings/MyPreferencesForm";
import { AppearanceSetting } from "../components/settings/AppearanceSetting";
import { RolesTeams } from "../components/settings/RolesTeams";
import { SETTINGS_TAB_LIST, SettingsNavContext, linkedSettingsTab } from "../components/settings/settingsNav";
import { clubDraft, profilePatch, validateClub, validateDefaults, validateProfile } from "../data/settings";
import { Empty, Info } from "../components/ui";
import { officers } from "../data/permissions";
import { ClosedRoles, RoleTools } from "./HandoffRoleChanges";
import { REMINDER_MODE_COPY, REMINDER_MODES, reminderModeTestId } from "../data/reminderMode";
import { PERSON_WEEKLY_EMAIL_LIMIT } from "../reminders/policy";
const WorkflowLibrary = lazy(() => import("../components/workflowLibrary/WorkflowLibrary"));
// Settings → Onboarding (docs/feedback-fix/CHECKLIST_MATRIX_CONTRACT.md): its own chunk, so the entry bundle does not grow.
const OnboardingChecklist = lazy(() => import("../components/settings/OnboardingChecklist"));
// Settings → Onboarding → Handover readings (2026-11-30): also its own chunk. It sits above the checklist, whose frozen-header
// frame is sized by what is below it on the page.
const HandoverReadings = lazy(() => import("../components/settings/HandoverReadings"));
// Settings → My preferences → Calendar sync (calendar option C, 2026-12-02): its own chunk too.
const CalendarSync = lazy(() => import("../components/settings/CalendarSync"));
// Settings → Playbook (2026-12-02): who manages club rules and who edits tips. Its own chunk too.
const PlaybookSettings = lazy(() => import("../components/settings/PlaybookSettings"));
export function InviteLink({ code }) {
    const url = `${window.location.origin}${window.location.pathname}#/join?invite=${encodeURIComponent(code)}`;
    const [copied, setCopied] = useState(false);
    return _jsxs("div", { className: "form-stack", children: [_jsxs("label", { children: ["Officer setup link", _jsx("input", { readOnly: true, value: url, onFocus: e => e.target.select() })] }), _jsxs("div", { className: "action-row", children: [_jsx("button", { type: "button", className: "btn", onClick: async () => { try {
                            await navigator.clipboard.writeText(url);
                            setCopied(true);
                        }
                        catch {
                            setCopied(false);
                        } }, children: copied ? "Copied" : "Copy invite link" }), _jsx("a", { className: "btn", href: url, children: "Try officer setup" }), _jsx(Info, { children: "Same-browser demo invitation: choose a fictional officer to try their setup." })] })] });
}
const TABS = SETTINGS_TAB_LIST;
const PermissionsSettings = lazy(() => import("../components/settings/PermissionsSettings"));
/** Settings in seven small sections; every change saves itself, with Undo (decision 5). */
export default function Settings() {
    const { canNudge } = useViewer();
    const tabs = TABS.filter(t => canNudge || !t.lead);
    // A section can be opened by link (#/settings?tab=roles) or by another section (Roles & teams ↔ Workflow).
    const [params, setParams] = useSearchParams();
    const linked = linkedSettingsTab(params.get("tab"), params.has("reminders"));
    const [tab, setTab] = useState(() => linked ?? (canNudge ? "club" : "me"));
    useEffect(() => { if (linked)
        setTab(linked); }, [linked]);
    const go = useCallback((next) => {
        setTab(next);
        if (params.has("tab"))
            setParams(current => { const copy = new URLSearchParams(current); copy.delete("tab"); return copy; }, { replace: true });
    }, [params, setParams]);
    const active = tabs.some(t => t.id === tab) ? tab : "me";
    return _jsxs(SettingsNavContext.Provider, { value: go, children: [_jsx(PageHead, { path: "/settings" }), _jsxs("div", { className: "settings", children: [_jsx("nav", { className: "settings-nav", "aria-label": "Settings sections", children: tabs.map(t => _jsx("button", { type: "button", "aria-current": active === t.id ? "page" : undefined, onClick: () => go(t.id), children: t.label }, t.id)) }), _jsx("div", { className: "settings-body", children: active === "me" ? _jsx(MySettings, {}) : active === "permissions" ? _jsx(Suspense, { fallback: _jsx("p", { children: "Loading permissions\u2026" }), children: _jsx(PermissionsSettings, {}) }) : active === "workflow" ? _jsx(Suspense, { fallback: _jsx("p", { children: "Loading workflows\u2026" }), children: _jsx(WorkflowLibrary, {}) }) : active === "playbook" ? _jsxs("div", { className: "form-stack", children: [_jsx(Suspense, { fallback: _jsx("p", { children: "Loading Playbook settings\u2026" }), children: _jsx(PlaybookSettings, {}) }), _jsx(Admin, {})] }) : active === "onboarding" ? _jsxs("div", { className: "form-stack", children: [_jsx(Suspense, { fallback: _jsx("p", { children: "Loading readings\u2026" }), children: _jsx(HandoverReadings, {}) }), _jsx(Suspense, { fallback: _jsx("p", { children: "Loading checklist\u2026" }), children: _jsx(OnboardingChecklist, {}) })] }) : _jsx(ClubSettings, { tab: active === "people" ? "roles" : "club" }) })] })] });
}
/** Debounced auto-save with a single Undo step. */
function useAutosave(value, saved, valid, commit) {
    const { persistenceFailed } = useStore();
    const [status, setStatus] = useState(null);
    const [attempt, setAttempt] = useState(0);
    const first = useRef(true);
    useEffect(() => {
        if (first.current) {
            first.current = false;
            return;
        }
        if (JSON.stringify(value) === JSON.stringify(saved))
            return;
        const error = valid(value);
        if (error) {
            setStatus({ text: error });
            return;
        }
        const before = saved;
        const t = setTimeout(() => { setStatus(commit(value) === false ? { text: "Saving failed. Your changes are kept here.", failed: true } : { text: "Saved.", undo: before }); }, 500);
        return () => clearTimeout(t);
    }, [JSON.stringify(value), attempt]);
    return { status: status?.undo !== undefined && persistenceFailed ? { ...status, text: "Saving failed. Changes are only on screen.", failed: true } : status, clear: () => setStatus(null), retry: () => setAttempt(n => n + 1) };
}
function ClubSettings({ tab }) {
    const { state, tryDispatch } = useStore();
    const [draft, setDraft] = useState(() => clubDraft(state));
    const [defaults, setDefaults] = useState(() => structuredClone(state.org.settings));
    const saved = { draft: clubDraft(state), defaults: state.org.settings };
    const { status, clear, retry } = useAutosave({ draft, defaults }, saved, v => validateClub(v.draft) ?? validateDefaults(v.defaults), v => tryDispatch({ type: "saveClubSettings", draft: v.draft, defaults: v.defaults }));
    const undo = (prev) => { if (!tryDispatch({ type: "saveClubSettings", draft: prev.draft, defaults: prev.defaults }))
        return; setDraft(structuredClone(prev.draft)); setDefaults(structuredClone(prev.defaults)); clear(); };
    const p = defaults.silenceProtocol;
    // "Choose how reminders go out" on the reminder centre links here with ?reminders=1: scroll to the choice.
    const [params] = useSearchParams();
    const openReminders = tab === "club" && params.has("reminders"); // until wave 2 moves the choice to Reminders & deadlines
    const reminderBox = useRef(null);
    useEffect(() => { if (openReminders)
        reminderBox.current?.scrollIntoView({ block: "center" }); }, [openReminders]);
    const saveStatus = _jsx(SaveStatus, { status: status, onUndo: undo, onRetry: retry });
    // "Close role" in the inspector changes the saved roles at once. The draft takes the saved roles and people again, and the
    // save line (with its Undo) goes, so neither the next autosave nor an Undo can bring the closed role back.
    const closedCount = state.archivedRoles.length;
    const seenClosed = useRef(closedCount);
    useEffect(() => {
        if (seenClosed.current === closedCount)
            return;
        seenClosed.current = closedCount;
        const fresh = clubDraft(state);
        setDraft(d => ({ ...d, roles: fresh.roles, people: fresh.people }));
        clear();
    }, [closedCount]);
    // Roles & teams: the chart (or contact list) card with its inspector, then closed roles and invitations as before.
    if (tab === "roles")
        return _jsxs("div", { className: "form-stack", "data-testid": "club-settings", children: [_jsx(RolesTeams, { roles: draft.roles, people: draft.people, onChange: (roles, people = draft.people) => setDraft({ ...draft, roles, people }), status: saveStatus, roleTools: roleId => _jsx(RoleTools, { roleId: roleId }) }), _jsxs("section", { className: "card form-stack rt-after", "aria-label": "Closed roles and invitations", children: [_jsx(ClosedRoles, {}), _jsxs("details", { className: "more", children: [_jsx("summary", { children: "Invite officers" }), _jsx(InviteLink, { code: state.org.inviteCode })] })] })] });
    return _jsxs("section", { className: "card form-stack", "data-testid": "club-settings", children: [tab === "club" && _jsxs(_Fragment, { children: [_jsx("h2", { children: "Club" }), _jsxs("div", { className: "form-grid", children: [_jsxs("label", { children: ["Club name", _jsx("input", { value: draft.name, maxLength: 80, onChange: e => setDraft({ ...draft, name: e.target.value }) })] }), _jsxs("label", { children: ["School", _jsx("input", { readOnly: true, value: state.org.school })] })] }), _jsxs("label", { children: ["Club mission", _jsx("textarea", { maxLength: 300, rows: 2, value: draft.mission, onChange: e => setDraft({ ...draft, mission: e.target.value }) })] }), _jsxs("label", { children: ["Planning notes", _jsx("textarea", { maxLength: 2000, rows: 3, value: draft.workspace.planningNotes, onChange: e => setDraft({ ...draft, workspace: { ...draft.workspace, planningNotes: e.target.value } }) })] }), _jsxs("fieldset", { ref: reminderBox, "data-testid": "settings-reminder-mode", children: [_jsx("legend", { className: "small muted", children: REMINDER_MODE_COPY.title }), REMINDER_MODES.map(m => _jsxs("label", { className: "check-label", children: [_jsx("input", { type: "radio", name: "reminder-mode", "data-testid": `settings-${reminderModeTestId(m)}`, checked: defaults.reminderMode === m, onChange: () => setDefaults({ ...defaults, reminderMode: m }) }), REMINDER_MODE_COPY.options[m].title] }, m))] }), _jsxs("p", { className: "small muted", "data-testid": "reminder-plan-settings", children: ["At most ", PERSON_WEEKLY_EMAIL_LIMIT, " reminders per person a week. ", _jsx(Link, { to: "/", children: "Review plan" })] }), _jsxs("label", { children: ["Days early before ASU deadlines", _jsx("input", { type: "number", min: "0", max: "10", value: defaults.clubBufferBusinessDays, onChange: e => setDefaults({ ...defaults, clubBufferBusinessDays: Number(e.target.value) }) })] }), _jsxs("details", { className: "more", "data-testid": "tasks-events-settings", children: [_jsx("summary", { children: "More" }), _jsxs("div", { className: "form-stack", children: [_jsxs("div", { className: "form-grid", children: [_jsxs("label", { children: ["Task length", _jsx("select", { "aria-label": "Usual task length", value: defaults.taskDueDays ?? 5, onChange: e => setDefaults({ ...defaults, taskDueDays: Number(e.target.value) }), children: TASK_DUE_CHOICES.map(d => _jsxs("option", { value: d, children: [d, " days"] }, d)) })] }), _jsxs("label", { children: ["Reminder limit per task", _jsx("input", { type: "number", min: "1", max: "3", value: defaults.maxRemindersPerTask, onChange: e => setDefaults({ ...defaults, maxRemindersPerTask: Number(e.target.value) }) })] }), ["presidentDay", "reassignDay", "retroDay"].map((key, i) => _jsxs("label", { children: [["Private check day", "Temporary owner day", "Recovery day"][i], _jsx("input", { type: "number", min: "1", max: "30", value: p[key], onChange: e => setDefaults({ ...defaults, silenceProtocol: { ...p, [key]: Number(e.target.value) } }) })] }, key))] }), _jsxs("fieldset", { children: [_jsx("legend", { className: "small muted", children: "Who can create events" }), [["leads", "President and VP"], ["chosen", "President, VP and officers I choose"], ["everyone", "Every officer"]].map(([v, label]) => _jsxs("label", { className: "check-label", children: [_jsx("input", { type: "radio", name: "event-creators", checked: (defaults.eventCreators ?? "leads") === v, onChange: () => setDefaults({ ...defaults, eventCreators: v }) }), label] }, v)), defaults.eventCreators === "chosen" && _jsx("div", { className: "form-stack", children: officers(state).filter(p => !["president", "vice_president"].includes(state.roles.find(r => r.id === p.roleId)?.fn ?? "")).map(p => _jsxs("label", { className: "check-label", children: [_jsx("input", { type: "checkbox", checked: (defaults.eventCreatorIds ?? []).includes(p.id), onChange: e => setDefaults({ ...defaults, eventCreatorIds: e.target.checked ? [...(defaults.eventCreatorIds ?? []), p.id] : (defaults.eventCreatorIds ?? []).filter(id => id !== p.id) }) }), p.name] }, p.id)) })] })] })] }), _jsx("div", { className: "action-row", children: _jsx(Link, { className: "btn", to: "/welcome/setup", children: "Replay setup" }) })] }), saveStatus] });
}
function SaveStatus({ status, onUndo, onRetry }) {
    if (!status)
        return null;
    return _jsxs("p", { role: "status", className: `save-status ${status.undo && !status.failed ? "ok" : "err"}`, children: [status.text, status.failed && onRetry && _jsx("button", { type: "button", className: "link", onClick: onRetry, children: "Retry saving" }), status.undo !== undefined && _jsx("button", { type: "button", className: "link", onClick: () => onUndo(status.undo), children: "Undo" })] });
}
function MySettings() {
    const { state, dispatch, exportData } = useStore();
    const { person, role } = useViewer();
    const bufferDays = personalBuffer(state, person).days; // the engine's number; only this officer sees it
    return _jsxs("section", { className: "card form-stack", "data-testid": "my-settings", children: [_jsx(MyForm, {}, person.id), _jsx(AppearanceSetting, {}), _jsxs("details", { className: "more", children: [_jsx("summary", { children: "My extra days" }), _jsxs("p", { className: "small", "data-testid": "my-buffer", children: ["Private: ", bufferDays, " extra ", bufferDays === 1 ? "day" : "days", "."] }), _jsxs("label", { className: "check-label", children: [_jsx("input", { type: "checkbox", checked: person.retainBufferAtHandoff ?? false, onChange: e => dispatch({ type: "handoffAction", action: { kind: "retainBuffer", keep: e.target.checked } }) }), "Keep my extra days when I hand off (", role?.displayName, ")"] })] }), _jsxs("details", { className: "more", children: [_jsx("summary", { children: "Calendar sync" }), _jsx(Suspense, { fallback: _jsx("p", { children: "Loading calendar sync\u2026" }), children: _jsx(CalendarSync, {}) })] }), _jsx("div", { className: "action-row", children: _jsx("button", { type: "button", className: "btn", "data-testid": "export-data", onClick: exportData, children: "Export my data" }) })] });
}
function MyForm() {
    const { state, dispatch } = useStore();
    const { person } = useViewer();
    const [draft, setDraft] = useState(() => structuredClone(profilePatch(person)));
    const { status, clear } = useAutosave(draft, profilePatch(person), d => validateProfile(d) ?? (state.people.some(p => p.id !== person.id && p.name.toLowerCase() === d.name.trim().toLowerCase()) ? "Choose a distinct fictional name." : null), d => dispatch({ type: "saveProfile", personId: person.id, patch: d }));
    return _jsxs(_Fragment, { children: [_jsx("h2", { children: "My preferences" }), _jsx(RoleCard, { state: state, personId: person.id }), _jsx(MyPreferencesForm, { value: draft, onChange: setDraft }), _jsx(SaveStatus, { status: status, onUndo: (prev) => { dispatch({ type: "saveProfile", personId: person.id, patch: prev }); setDraft(structuredClone(prev)); clear(); } })] });
}
function Admin() {
    const { state, dispatch } = useStore();
    return _jsxs("section", { className: "card form-stack", children: [_jsx("h2", { children: "Admin" }), _jsx("h3", { children: "Reported answers" }), state.feedback.length ? _jsx("ul", { className: "inbox-list", children: state.feedback.map(f => _jsxs("li", { children: [_jsx("span", { className: "small", children: f.text.slice(0, 160) }), _jsxs("span", { className: "action-row", children: [_jsx("span", { className: "tag", children: f.resolved ? "Reviewed" : "Needs review" }), !f.resolved && _jsx("button", { className: "btn small", onClick: () => dispatch({ type: "resolveReport", id: f.id }), children: "Mark reviewed" })] })] }, f.id)) }) : _jsx(Empty, { children: "No reports yet." })] });
}
