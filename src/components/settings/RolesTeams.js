import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useRef, useState } from "react";
import { useStore } from "../../data/store";
import { MAX_DUTIES } from "../../data/structure";
import { addRole, asuDigits, canAddRole, canRemoveRole, holderOf, patchPerson, patchRole, removeRole, reportsToChoices } from "../../data/roleEdits";
import { MAX_WORKFLOW_TEAMS, nextTeamName, savableRoleTeams, teamDeleteBlock, teamNameError, teamSnapshot, teamStepCounts, withRoleTeam } from "../../data/workflowTeamSettings";
import { TEAM_TONES } from "../../engine/teamOrgChart";
import { useRail } from "../rail/RailContext";
import { RolesTable } from "./RolesTable";
import { TeamOrgChart } from "./TeamOrgChart";
import { useSettingsNav } from "./settingsNav";
const steps = (n) => `${n} ${n === 1 ? "step" : "steps"}`;
const detailId = (s) => `${s.kind}:${s.id}`;
/**
 * Settings → Roles & teams (concept C, docs/feedback-fix/ROLES_TEAMS_CONCEPTS_2026-11-19.md): the organization chart with workflow
 * teams as coloured areas. The selected role or team opens in the side panel's Details tab, as a workflow step does; the page no
 * longer draws a second inspector column beside the chart (Juanxi, 2026-12-02). Roles and people are the ClubSettings draft
 * (`onChange`, saved by its autosave with Undo; `status` is that save line). Teams are the organization's workflow teams, the same
 * ones the Settings → Workflow canvas uses; they save at once with saveWorkflowTeams, with their own Undo. `roleTools` adds the
 * page's own tools under a saved role in its editor (Settings passes "Change this role").
 */
export function RolesTeams({ roles, people, onChange, status, roleTools }) {
    const { state, tryDispatch } = useStore();
    const rail = useRail();
    const go = useSettingsNav();
    const [view, setView] = useState("chart");
    const [picked, setPicked] = useState(null);
    const [teamStatus, setTeamStatus] = useState(null);
    const [rev, setRev] = useState(0);
    const { teams, roleTeams } = teamSnapshot(state);
    const { templateName, counts } = teamStepCounts(state);
    const valid = !!picked && (picked.kind === "role" ? roles.some(r => r.id === picked.id) : teams.some(t => t.id === picked.id));
    // Details shows this page's editor only while it holds our selection; closing Details (✕ or Escape) deselects the chart.
    const ours = !!picked && rail.detail?.kind === "roles" && rail.detail.id === detailId(picked);
    const selected = ours && valid && view === "chart" ? picked : null;
    const select = (next) => { setPicked(next); setView("chart"); rail.show({ kind: "roles", id: detailId(next) }); };
    const close = () => { setPicked(null); rail.closeDetail(); };
    const teamTag = (roleId) => { const i = teams.findIndex(t => t.id === roleTeams[roleId]); return i < 0 || state.roles.find(r => r.id === roleId)?.fn === "advisor" ? null : { name: teams[i].name, tone: i % TEAM_TONES }; };
    /** Every team change saves at once; Undo puts back the teams and role map from before it. */
    const saveTeams = (next, text, before = teamSnapshot(state)) => {
        if (!tryDispatch({ type: "saveWorkflowTeams", teams: next.teams, roleTeams: savableRoleTeams(state, next.teams, next.roleTeams) })) {
            setTeamStatus({ text: "Could not save the team change.", failed: true });
            return false;
        }
        setTeamStatus({ text, undo: before });
        return true;
    };
    const undoTeams = (before) => {
        if (!tryDispatch({ type: "saveWorkflowTeams", teams: before.teams, roleTeams: savableRoleTeams(state, before.teams, before.roleTeams) })) {
            setTeamStatus({ text: "Could not undo: the teams changed in Workflow since.", failed: true });
            return;
        }
        setTeamStatus(null);
        setRev(n => n + 1);
    };
    const plusRole = () => { const next = addRole(roles); onChange(next.roles); select({ kind: "role", id: next.role.id }); };
    const plusTeam = () => {
        const team = { id: crypto.randomUUID(), name: nextTeamName(teams) };
        if (saveTeams({ teams: [...teams, team], roleTeams }, `Added ${team.name}.`))
            select({ kind: "team", id: team.id });
    };
    const showView = (next) => { setView(next); if (next === "list" && ours)
        close(); };
    const teamLine = teamStatus && _jsxs("p", { role: "status", "data-testid": "team-save-status", className: `save-status ${teamStatus.failed ? "err" : "ok"}`, children: [teamStatus.text, teamStatus.undo && _jsx("button", { type: "button", className: "link", onClick: () => undoTeams(teamStatus.undo), children: "Undo" })] });
    // The save lines sit with the editor while Details shows it, and under the chart or list otherwise (never both).
    const linesInDetails = !!selected && rail.open && rail.tab === "details";
    // The editor in Details, refreshed whenever what it shows changes and taken out when the selection goes.
    useEffect(() => {
        if (!selected)
            return;
        rail.setWorkflowDetail(_jsxs("section", { className: "form-stack rt-inspector", "aria-labelledby": "rt-inspector-title", "data-testid": "roles-inspector", children: [selected.kind === "role"
                    ? _jsx(RoleInspector, { role: roles.find(r => r.id === selected.id), roles: roles, people: people, onChange: onChange, teams: teams, counts: counts, templateName: templateName, onTeam: (roleId, teamId) => { const next = withRoleTeam(state, roleId, teamId); if (next)
                            saveTeams(next, `Team saved for ${roles.find(r => r.id === roleId)?.displayName ?? "the role"}.`); }, onRemoved: close, onWorkflow: () => go("workflow"), tools: roleTools }, selected.id)
                    : _jsx(TeamInspector, { team: teams.find(t => t.id === selected.id), roles: roles, people: people, counts: counts, templateName: templateName, onSelectRole: id => select({ kind: "role", id }), onWorkflow: () => go("workflow"), onSave: saveTeams, onDeleted: close }, `${selected.id}-${rev}`), linesInDetails && _jsxs(_Fragment, { children: [status, teamLine] })] }));
        return () => rail.setWorkflowDetail(null);
    }, [selected?.kind, selected?.id, roles, people, state, status, teamStatus, rev, onChange, roleTools, linesInDetails]);
    // A role closed or removed elsewhere (or a new one taken back by Undo) leaves nothing to show: close Details, not an empty editor.
    useEffect(() => { if (ours && !valid)
        close(); }, [ours, valid]);
    // Leaving People & roles for another Settings tab takes its editor out of Details.
    const detailNow = useRef(rail.detail);
    detailNow.current = rail.detail;
    const closeDetail = rail.closeDetail;
    useEffect(() => () => { if (detailNow.current?.kind === "roles")
        closeDetail(); }, [closeDetail]);
    return _jsxs("section", { className: "card form-stack rt-main", "aria-labelledby": "rt-title", children: [_jsxs("header", { className: "rt-head", children: [_jsx("div", { children: _jsx("h2", { id: "rt-title", children: "Roles & teams" }) }), _jsxs("div", { className: "action-row", children: [_jsxs("div", { className: "seg", role: "group", "aria-label": "Roles view", children: [_jsx("button", { type: "button", "aria-pressed": view === "chart", onClick: () => showView("chart"), children: "Chart" }), _jsx("button", { type: "button", "aria-pressed": view === "list", onClick: () => showView("list"), children: "Contact list" })] }), _jsx("button", { type: "button", className: "btn small", disabled: !canAddRole(roles), onClick: plusRole, children: "+ Role" }), _jsx("button", { type: "button", className: "btn small", disabled: teams.length >= MAX_WORKFLOW_TEAMS, title: teams.length >= MAX_WORKFLOW_TEAMS ? `Up to ${MAX_WORKFLOW_TEAMS} teams.` : undefined, onClick: plusTeam, children: "+ Team" })] })] }), view === "chart"
                ? _jsx(TeamOrgChart, { roles: roles, people: people, teams: teams, roleTeams: roleTeams, stepCounts: counts, selected: selected, onSelect: select })
                : _jsx(RolesTable, { roles: roles, people: people, teamOf: teamTag, onChange: onChange }), !linesInDetails && _jsxs(_Fragment, { children: [status, teamLine] })] });
}
function RoleInspector({ role, roles, people, teams, counts, templateName, onChange, onTeam, onRemoved, onWorkflow, tools }) {
    const { state } = useStore();
    const person = holderOf(people, role);
    const changePerson = (patch) => { if (person)
        onChange(roles, patchPerson(people, person.id, patch)); };
    const saved = state.roles.find(r => r.id === role.id);
    const teamId = saved ? state.org.workflowRoleTeams?.[role.id] ?? "" : "";
    const team = teams.find(t => t.id === teamId);
    const teamNote = role.fn === "advisor" ? "Advisors are not part of workflow teams." : !saved ? "Choose a team once the new role is saved." : !teams.length ? "Add a team first." : null;
    return _jsxs(_Fragment, { children: [_jsx("h2", { id: "rt-inspector-title", className: "rt-inspector-title", children: role.displayName.trim() || "Untitled role" }), _jsxs("label", { children: ["Title", _jsx("input", { type: "text", value: role.displayName, maxLength: 60, onChange: e => onChange(patchRole(roles, role.id, { displayName: e.target.value }, !saved)) })] }), person
                ? _jsxs("label", { children: ["Officer name", _jsx("input", { type: "text", value: person.name, maxLength: 80, onChange: e => changePerson({ name: e.target.value }) })] })
                : _jsxs("div", { className: "form-stack tight", children: [_jsx("span", { className: "cap", children: "Officer" }), _jsx("p", { className: "small muted", children: "Open position" })] }), _jsxs("label", { children: ["Reports to", _jsxs("select", { "aria-label": "Reports to", value: role.reportsToId ?? "", onChange: e => onChange(patchRole(roles, role.id, { reportsToId: e.target.value || null })), children: [_jsx("option", { value: "", children: "Nobody (top)" }), reportsToChoices(roles, role.id).map(x => _jsx("option", { value: x.id, children: x.displayName }, x.id))] })] }), _jsxs("div", { className: "form-stack tight", children: [_jsxs("label", { children: ["Team", _jsxs("select", { "aria-label": "Team", value: team ? team.id : "", disabled: !!teamNote, "aria-describedby": "rt-team-note", onChange: e => onTeam(role.id, e.target.value), children: [teams.map(t => _jsx("option", { value: t.id, children: t.name }, t.id)), _jsx("option", { value: "", children: "Not in a team" })] })] }), _jsx("p", { className: "small muted", id: "rt-team-note", children: teamNote ?? (team ? _jsxs(_Fragment, { children: ["Owns ", steps(counts[team.id] ?? 0), " in ", templateName, ". ", _jsx("button", { type: "button", className: "link", onClick: onWorkflow, children: "Open in Workflow \u2192" })] }) : "Not in a team") })] }), person && _jsxs(_Fragment, { children: [_jsxs("label", { children: ["Email", _jsx("input", { type: "email", value: person.email, maxLength: 120, onChange: e => changePerson({ email: e.target.value }) })] }), _jsxs("div", { className: "rt-pair", children: [_jsxs("label", { children: ["Phone", _jsx("input", { type: "tel", value: person.phone, maxLength: 18, onChange: e => changePerson({ phone: e.target.value }) })] }), _jsxs("label", { children: ["ASU ID", _jsx("input", { type: "text", inputMode: "numeric", maxLength: 10, value: person.asuId ?? "", onChange: e => changePerson({ asuId: asuDigits(e.target.value) }) })] })] })] }), _jsxs("label", { children: ["Duties", _jsx("textarea", { "aria-label": "Duties", rows: 4, maxLength: MAX_DUTIES, value: role.duties ?? "", onChange: e => onChange(patchRole(roles, role.id, { duties: e.target.value })) })] }), saved && tools?.(role.id), canRemoveRole(role, people) && _jsx("div", { className: "action-row", children: _jsx("button", { type: "button", className: "btn small btn-quiet", "aria-label": `Remove ${role.displayName}`, onClick: () => { onChange(removeRole(roles, role.id)); onRemoved(); }, children: "Remove role" }) })] });
}
function TeamInspector({ team, roles, people, counts, templateName, onSelectRole, onWorkflow, onSave, onDeleted }) {
    const { state } = useStore();
    const { teams, roleTeams } = teamSnapshot(state);
    const [name, setName] = useState(team.name);
    const before = useRef(null);
    const error = teamNameError(teams, team.id, name);
    const members = roles.filter(r => r.fn !== "advisor" && state.roles.some(s => s.id === r.id) && roleTeams[r.id] === team.id);
    const block = teamDeleteBlock(state, team.id);
    const rename = (value) => {
        setName(value);
        if (teamNameError(teams, team.id, value) || value.trim() === team.name)
            return;
        onSave({ teams: teams.map(t => t.id === team.id ? { ...t, name: value } : t), roleTeams }, "Team renamed.", before.current ?? undefined);
    };
    return _jsxs(_Fragment, { children: [_jsx("h2", { id: "rt-inspector-title", className: "rt-inspector-title", children: team.name }), _jsxs("label", { children: ["Team name", _jsx("input", { type: "text", value: name, maxLength: 80, "aria-invalid": !!error, "aria-describedby": error ? "rt-team-name-error" : undefined, onFocus: () => { before.current = teamSnapshot(state); }, onChange: e => rename(e.target.value) })] }), error && _jsx("p", { className: "small", role: "alert", id: "rt-team-name-error", children: error }), _jsxs("div", { className: "form-stack tight", children: [_jsx("span", { className: "cap", id: "rt-team-roles", children: "Roles" }), members.length
                        ? _jsx("ul", { className: "rt-team-roles", "aria-labelledby": "rt-team-roles", children: members.map(r => _jsx("li", { children: _jsxs("button", { type: "button", className: "link", onClick: () => onSelectRole(r.id), children: [r.displayName, " \u00B7 ", holderOf(people, r)?.name || "Open position"] }) }, r.id)) })
                        : _jsx("p", { className: "small muted", children: "No roles yet. Choose this team on a role." })] }), _jsxs("p", { className: "small muted", children: [steps(counts[team.id] ?? 0), " in ", templateName, ". ", _jsx("button", { type: "button", className: "link", onClick: onWorkflow, children: "Open in Workflow \u2192" })] }), _jsxs("div", { className: "form-stack tight", children: [_jsx("div", { className: "action-row", children: _jsx("button", { type: "button", className: "btn small", disabled: !!block, "aria-describedby": block ? "rt-team-delete-reason" : undefined, onClick: () => { if (onSave({ teams: teams.filter(t => t.id !== team.id), roleTeams }, `Deleted ${team.name}.`))
                                onDeleted(); }, children: "Delete team" }) }), block && _jsx("p", { className: "small muted", id: "rt-team-delete-reason", children: block })] })] });
}
