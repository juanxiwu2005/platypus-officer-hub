import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef, useState } from "react";
import { useStore } from "../../data/store";
import { TEAM_TONES } from "../../engine/teamOrgChart";
import { onboardingCopy } from "../copy";
import { useOnboardingDraft } from "../draft";
import { useFlow } from "../engine/useFlow";
import { recordSetup } from "../record";
import { nextRoleId } from "./setup/chart";
import { addRoleUnder, groupOf, groupsError, sampleNames } from "./setup/groups";
import { moveForward, SetupScreen } from "./setup/Screen";
import { SetupChart } from "./setup/SetupChart";
import { finishSetup } from "./team/finish";
import { applyReading, bossChoices, removeRole, renameRole, setPersonName, setReportsTo, validateTeam } from "./team/rows";
const c = onboardingCopy.founder.team;
/**
 * Founder screen 5 (ob-7, design A option 1, Juanxi 2026-12-02): who does what, edited on the organization chart itself. Pressing a card
 * opens that one role beside the chart (below it on a phone): its title, the officer's name, who it reports to and its work group. Only
 * that role's fields are on screen. "+ Role under …" adds a card below the chosen one in the same group, so reporting lines mostly set
 * themselves; Enter or Next role walks the chart, so a president can type every name in a row. Emails, phones and ASU IDs are never
 * asked: officers add their own. Continue creates the club with completeSetup, as Start workspace did, with its work groups and
 * reminders sent automatically (Juanxi, 2026-12-02); the first event comes later, in the tour.
 */
export function Team() {
    const { state, tryDispatch } = useStore();
    const { draft, update, clear } = useOnboardingDraft();
    const flow = useFlow();
    const { roles, people } = draft.club;
    const [picked, setPicked] = useState(null);
    const [focus, setFocus] = useState(null);
    const [saveError, setSaveError] = useState("");
    const started = useRef(false);
    const editor = useRef(null);
    const firstOpen = roles.find(r => r.fn !== "president" && !people.some(p => p.id === r.holderId && p.name.trim()));
    const selectedId = roles.some(r => r.id === picked) ? picked : (firstOpen ?? roles[0])?.id ?? null;
    const selected = roles.find(r => r.id === selectedId) ?? null;
    useEffect(() => {
        if (!focus)
            return;
        const el = document.querySelector(`[data-setup-field="${focus.field}"]`) ?? document.querySelector(`[data-setup-field="title"]`);
        el?.focus({ preventScroll: true });
        if (focus.field === "title")
            el?.select();
        // On a phone the editor sits under the chart: bring it into view when a card is pressed.
        if (editor.current && window.matchMedia?.("(max-width: 760px)").matches)
            editor.current.scrollIntoView({ block: "nearest" });
        setFocus(null);
    }, [focus]);
    if (!flow)
        return null;
    const edit = (fn) => { setSaveError(""); update(d => ({ ...fn(d), structureTouched: true })); };
    const editClub = (fn) => edit(d => ({ ...d, club: { ...d.club, ...fn(d.club) } }));
    const pick = (id, field = "person") => { setPicked(id); setFocus({ id, field }); };
    const nameOf = (role) => people.find(p => p.id === role.holderId)?.name ?? "";
    const next = () => { if (!selected)
        return; const id = nextRoleId(roles, selected.id); if (id)
        pick(id); };
    const enterNext = (e) => { if (e.key === "Enter") {
        e.preventDefault();
        next();
    } };
    const addUnder = (parent) => {
        const made = addRoleUnder(roles, parent?.id ?? null);
        if (!made)
            return;
        const group = parent ? groupOf(draft.teams, draft.roleTeams, parent) : "";
        edit(d => ({ ...d, club: { ...d.club, roles: made.roles }, roleTeams: { ...d.roleTeams, [made.id]: group } }));
        pick(made.id, "title");
    };
    const remove = (role) => {
        edit(d => { const { [role.id]: _gone, ...rest } = d.roleTeams; void _gone; return { ...d, club: { ...d.club, ...removeRole(d.club.roles, d.club.people, role.id) }, roleTeams: rest }; });
        if (role.reportsToId)
            pick(role.reportsToId);
    };
    // A constitution reading that arrives after the president edited the chart is not applied on its own: offer it instead (as up to ob-6).
    const reading = draft.reading;
    const useSuggestions = () => {
        if (reading.status !== "ready")
            return;
        const read = reading.read;
        setSaveError("");
        setPicked(null);
        update(d => ({ ...d, applied: true, structureTouched: false, roleTeams: {}, club: applyReading(d.club, read, d.missionTouched) }));
    };
    const checked = validateTeam(draft.club);
    const problem = checked.error ?? groupsError(draft.teams);
    const replaces = state.org.setupCompletedOn !== null;
    const start = () => {
        if (started.current)
            return;
        if (checked.error) {
            setSaveError(checked.error);
            return;
        }
        const plan = finishSetup(draft, checked);
        if (!plan.ok) {
            setSaveError(plan.problem);
            return;
        }
        started.current = true;
        if (!tryDispatch({ type: "completeSetup", draft: plan.club, event: null, date: "", inviteCode: draft.inviteCode, clubBufferBusinessDays: draft.buffer, workflow: draft.steps, workflowBranches: draft.workflowBranches, reminderMode: "auto_email", teams: plan.teams })) {
            started.current = false;
            setSaveError(c.saveFailed);
            return;
        }
        recordSetup("start-workspace");
        moveForward(flow);
        clear();
    };
    const keep = replaces ? _jsx("button", { type: "button", className: "btn btn-quiet", onClick: () => { recordSetup("keep-demo"); flow.exit(); }, children: c.keep }) : null;
    return _jsxs(SetupScreen, { id: "ob-team", title: c.title, wide: true, canNext: !problem, onNext: start, footer: keep, children: [reading.status === "reading" && _jsxs("p", { className: "notice ai-note", role: "status", children: [_jsx("span", { className: "spin", "aria-hidden": "true" }), onboardingCopy.founder.constitution.reading] }), reading.status === "ready" && !draft.applied && _jsxs("p", { className: "notice ai-note", role: "status", children: [c.suggested, _jsx("button", { type: "button", className: "btn small", onClick: useSuggestions, children: c.use })] }), _jsxs("div", { className: "ob7-team", children: [_jsxs("div", { className: "ob7-panel", children: [_jsx(SetupChart, { roles: roles, people: people, teams: draft.teams, roleTeams: draft.roleTeams, selected: selectedId, onSelect: id => pick(id) }), _jsx("div", { className: "ob7-legend", "aria-hidden": "true", children: draft.teams.map((t, i) => _jsxs("span", { className: `wfx-tone-${i % TEAM_TONES}`, children: [t.name, " \u00B7 ", roles.filter(r => groupOf(draft.teams, draft.roleTeams, r) === t.id).length] }, t.id)) }), _jsxs("div", { className: "ob7-row", children: [_jsx("button", { type: "button", className: "btn small", onClick: () => addUnder(null), children: c.add }), _jsx("button", { type: "button", className: "btn btn-quiet small", onClick: () => editClub(club => sampleNames(club.roles, club.people)), children: c.sample })] })] }), selected && _jsxs("aside", { ref: editor, className: "ob7-editor", "aria-label": c.editing, children: [_jsx("h2", { children: selected.displayName.trim() || c.newRole }), _jsxs("label", { className: "ob7-label", children: [c.role, _jsx("input", { "data-setup-field": "title", value: selected.displayName, maxLength: 60, onKeyDown: enterNext, onChange: e => editClub(club => ({ ...club, roles: renameRole(club.roles, selected.id, e.target.value) })) })] }), _jsxs("label", { className: "ob7-label", children: [selected.fn === "president" ? c.you : c.officer, _jsx("input", { "data-setup-field": "person", value: nameOf(selected), maxLength: 80, placeholder: c.example, autoComplete: "off", onKeyDown: enterNext, onChange: e => editClub(club => setPersonName(club.roles, club.people, selected.id, e.target.value)) })] }), selected.fn !== "president" && _jsxs("label", { className: "ob7-label", children: [c.reportsTo, _jsxs("select", { value: selected.reportsToId ?? "", onChange: e => editClub(club => ({ ...club, roles: setReportsTo(club.roles, selected.id, e.target.value || null) })), children: [_jsx("option", { value: "", children: c.nobody }), bossChoices(roles, selected.id).map(x => _jsx("option", { value: x.id, children: x.displayName }, x.id))] })] }), selected.fn !== "advisor" && _jsxs("div", { className: "ob7-label", role: "group", "aria-label": c.group, children: [c.group, _jsx("div", { className: "ob7-chips", children: draft.teams.map((t, i) => {
                                            const on = groupOf(draft.teams, draft.roleTeams, selected) === t.id;
                                            return _jsx("button", { type: "button", className: `ob7-chip wfx-tone-${i % TEAM_TONES}`, "aria-pressed": on, onClick: () => edit(d => ({ ...d, roleTeams: { ...d.roleTeams, [selected.id]: t.id } })), children: t.name }, t.id);
                                        }) })] }), _jsxs("div", { className: "ob7-editor-acts", children: [_jsx("button", { type: "button", className: "btn small", onClick: () => addUnder(selected), children: c.addUnder.replace("{role}", selected.displayName.trim() || c.newRole) }), selected.fn !== "president" && _jsx("button", { type: "button", className: "btn btn-quiet small", onClick: () => remove(selected), children: c.remove }), _jsxs("button", { type: "button", className: "btn btn-primary small", onClick: next, children: [c.nextRole, " \u2192"] })] })] }, selected.id)] }), replaces && _jsx("p", { className: "ob7-warn", "data-testid": "replace-warning", children: c.replaceWarning }), (saveError || problem) && _jsx("p", { className: "ob7-error", role: "alert", children: saveError || problem })] });
}
