import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { OrgChart } from "../../components/setup/OrgChart";
import { MAX_DUTIES, MAX_ROLES } from "../../data/structure";
import { useStore } from "../../data/store";
import { onboardingCopy } from "../copy";
import { useOnboardingDraft } from "../draft";
import { useFlow } from "../engine/useFlow";
import { recordSetup } from "../record";
import { ConstitutionImport } from "./Constitution";
import { finishSetup } from "./team/finish";
import { addRole, applyReading, bossChoices, removeRole, renameRole, roleDepth, setDuties, setPersonName, setReportsTo, validateTeam } from "./team/rows";
const c = onboardingCopy.founder.team;
/**
 * A role title that wraps instead of being cut off ("Executive Vice Pr…" on a phone): a one-line text box that grows to fit its words, follows the
 * width it is given, and never takes a line break (Enter does nothing, pasted line breaks become spaces).
 */
function RoleTitle({ id, label, value, onChange }) {
    const box = useRef(null);
    useLayoutEffect(() => {
        const el = box.current;
        if (!el)
            return;
        const fit = () => { el.style.height = "auto"; el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`; };
        fit();
        if (typeof ResizeObserver === "undefined" || !el.parentElement)
            return;
        let width = el.parentElement.clientWidth;
        const watch = new ResizeObserver(() => { const w = el.parentElement?.clientWidth ?? width; if (w !== width) {
            width = w;
            fit();
        } });
        watch.observe(el.parentElement);
        return () => watch.disconnect();
    }, [value]);
    return _jsx("textarea", { ref: box, rows: 1, className: "ob-role-title", "data-role-input": id, "aria-label": label, value: value, maxLength: 60, onKeyDown: e => { if (e.key === "Enter")
            e.preventDefault(); }, onChange: e => onChange(e.target.value.replace(/[\r\n]+/g, " ")) });
}
/**
 * Screen 2 of 3 in the founder flow (ob-6, S6): a visibly indented reporting tree with Role, Person and Reports to always in view. Duties expand
 * independently, so changing hierarchy never unexpectedly opens a long text field. The organization chart under the list follows the rows.
 * "Import roles from your constitution" opens the constitution reading inline (it was its own screen up to ob-5).
 * Start workspace finishes setup, as Confirm's button did up to ob-5: the same completeSetup action and the same research record
 * (setupChoice "start-workspace"), then Invite. A ref stops a double click (or React's development double-run) from creating the club twice.
 * Only when a club was already set up in this browser does the screen warn that it will be replaced and offer Keep current demo.
 */
export function Team() {
    const { state, tryDispatch } = useStore();
    const { draft, update, clear } = useOnboardingDraft();
    const flow = useFlow();
    const { roles, people } = draft.club;
    const [error, setError] = useState("");
    const [importing, setImporting] = useState(() => !!draft.doc);
    const [focusId, setFocusId] = useState(null);
    const [dutiesId, setDutiesId] = useState(null);
    const addButton = useRef(null);
    const started = useRef(false);
    useEffect(() => {
        if (!focusId)
            return;
        document.querySelector(`[data-role-input="${focusId}"]`)?.focus();
        setFocusId(null);
    }, [focusId]);
    if (!flow)
        return null;
    const edit = (fn, structure = true) => { setError(""); update(d => ({ ...d, ...(structure ? { structureTouched: true } : {}), club: fn(d.club) })); };
    const holderName = (holderId) => people.find(p => p.id === holderId)?.name ?? "";
    const reading = draft.reading;
    const replaces = state.org.setupCompletedOn !== null;
    const start = () => {
        if (started.current)
            return;
        const checked = validateTeam(draft.club);
        if (checked.error) {
            setError(checked.error);
            return;
        }
        const plan = finishSetup(draft, checked, state.today);
        if (!plan.ok) {
            setError(plan.problem);
            return;
        }
        started.current = true;
        if (!tryDispatch({ type: "completeSetup", draft: plan.club, event: plan.event, date: plan.date, inviteCode: draft.inviteCode, clubBufferBusinessDays: draft.buffer, workflow: draft.steps, workflowBranches: draft.workflowBranches })) {
            started.current = false;
            setError(c.saveFailed);
            return;
        }
        recordSetup("start-workspace");
        flow.next();
        clear();
    };
    // Back keeps valid rows (with their emails made).
    const back = () => { const checked = validateTeam(draft.club); if (!checked.error)
        update(d => ({ ...d, club: { ...d.club, people: checked.people } })); flow.back(); };
    const add = () => {
        const made = addRole(roles);
        if (!made)
            return;
        edit(club => ({ ...club, roles: made.roles }));
        setFocusId(made.id);
    };
    const remove = (id) => { edit(club => { const x = removeRole(club.roles, club.people, id); return { ...club, ...x }; }); addButton.current?.focus(); };
    const useSuggestions = () => {
        if (reading.status !== "ready")
            return;
        const read = reading.read;
        update(d => ({ ...d, applied: true, structureTouched: false, club: applyReading(d.club, read, d.missionTouched) }));
        setError("");
    };
    return _jsxs("section", { className: "ob-card ob-team", "aria-labelledby": "ob-team-h", children: [_jsxs("div", { className: "ob-gt-head", children: [_jsx("h1", { id: "ob-team-h", children: c.title }), _jsx("p", { className: "ob-lead", children: c.invited })] }), _jsxs("div", { className: "ob-team-import", children: [_jsx("button", { type: "button", className: "btn btn-quiet small", "aria-expanded": importing, "aria-controls": "ob-const-import", onClick: () => setImporting(open => !open), children: onboardingCopy.founder.constitution.open }), importing && _jsx(ConstitutionImport, { id: "ob-const-import" })] }), !importing && reading.status === "reading" && _jsxs("p", { className: "notice ai-note", role: "status", children: [_jsx("span", { className: "spin", "aria-hidden": "true" }), onboardingCopy.founder.constitution.reading] }), reading.status === "ready" && !draft.applied && _jsxs("p", { className: "notice ai-note", role: "status", children: [c.suggested, _jsx("button", { type: "button", className: "btn small", onClick: useSuggestions, children: c.use })] }), _jsxs("div", { className: "ob-team-head", "aria-hidden": "true", children: [_jsx("span", { children: c.role }), _jsx("span", { children: c.person }), _jsx("span", { children: c.reportsTo }), _jsx("span", {})] }), _jsx("ul", { className: "ob-role-list", "data-testid": "team-rows", children: roles.map((r, i) => {
                    const president = r.fn === "president";
                    const depth = roleDepth(roles, r.id);
                    return _jsxs("li", { className: "ob-role", children: [_jsxs("div", { className: "ob-role-title-wrap", style: { "--ob-depth": depth }, children: [depth > 0 && _jsx("span", { className: "ob-role-branch", "aria-hidden": "true", children: "\u21B3" }), _jsx(RoleTitle, { id: r.id, label: `${c.role} ${i + 1}`, value: r.displayName, onChange: title => edit(club => ({ ...club, roles: renameRole(club.roles, r.id, title) })) })] }), _jsx("input", { type: "text", className: "ob-role-person", "aria-label": `${c.person} ${i + 1}`, placeholder: c.open, value: holderName(r.holderId), maxLength: 80, onChange: e => edit(club => ({ ...club, ...setPersonName(club.roles, club.people, r.id, e.target.value) })) }), president ? _jsx("span", { className: "ob-role-top", children: c.top }) : _jsxs("select", { className: "ob-role-boss", "aria-label": `${c.reportsTo} ${i + 1}`, value: r.reportsToId ?? "", onChange: e => edit(club => ({ ...club, roles: setReportsTo(club.roles, r.id, e.target.value || null) })), children: [_jsx("option", { value: "", children: c.nobody }), bossChoices(roles, r.id).map(x => _jsx("option", { value: x.id, children: x.displayName }, x.id))] }), !president && _jsx("button", { type: "button", className: "btn btn-quiet ob-role-x", "aria-label": `${c.remove} ${r.displayName || c.role}`, onClick: () => remove(r.id), children: "\u2715" }), _jsx("button", { type: "button", className: "btn btn-quiet ob-role-duties-toggle", "aria-expanded": dutiesId === r.id, "aria-controls": `ob-duties-${r.id}`, onClick: () => setDutiesId(current => current === r.id ? null : r.id), children: c.editDuties }), dutiesId === r.id && _jsxs("label", { id: `ob-duties-${r.id}`, className: "ob-role-duties", children: [_jsx("span", { className: "cap", children: c.duties }), _jsx("textarea", { "aria-label": `${c.duties} ${i + 1}`, rows: 3, maxLength: MAX_DUTIES, value: r.duties ?? "", onChange: e => edit(club => ({ ...club, roles: setDuties(club.roles, r.id, e.target.value) }), false) })] })] }, r.id);
                }) }), _jsx("div", { children: _jsx("button", { type: "button", ref: addButton, className: "btn small", disabled: roles.length >= MAX_ROLES, onClick: add, children: c.add }) }), _jsx(OrgChart, { roles: roles }), replaces && _jsx("p", { className: "ob-c9-warn", "data-testid": "replace-warning", children: c.replaceWarning }), error && _jsx("p", { role: "alert", className: "ob-gt-error", children: error }), _jsxs("div", { className: "ob-gt-nav", children: [_jsx("button", { type: "button", className: "btn", onClick: back, children: onboardingCopy.back }), _jsx("button", { type: "button", className: "btn btn-primary", onClick: start, children: c.start }), replaces && _jsx("div", { className: "ob-gt-skip", children: _jsx("button", { type: "button", className: "btn btn-quiet", onClick: () => { recordSetup("keep-demo"); flow.exit(); }, children: c.keep }) })] })] });
}
