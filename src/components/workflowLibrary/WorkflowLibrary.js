import { jsxs as _jsxs, jsx as _jsx, Fragment as _Fragment } from "react/jsx-runtime";
import { useCallback, useEffect, useRef, useState } from "react";
import { useStore } from "../../data/store";
import { getWorkflowTemplates, originalWorkflowPreset, STANDARD_WORKFLOW_TEMPLATE_ID, workflowTemplatePublishError } from "../../data/workflowTemplates";
import { WorkflowBuilder } from "../workflowBuilder/WorkflowBuilder";
import { createWorkflowMilestoneGraph } from "../../engine/workflowMilestones";
import { presetWorkflowStepTeams } from "../../data/workflowTeamDefaults";
import { MenuButton } from "./MenuButton";
import { ConfirmDialog } from "./ConfirmDialog";
import "./workflowLibrary.css";
const rawDraftOf = (template) => {
    if (template.draft)
        return structuredClone(template.draft);
    const version = template.versions[template.versions.length - 1];
    return { name: version.name, description: version.description, kind: version.kind, teamExecution: version.teamExecution, steps: structuredClone(version.steps), branches: structuredClone(version.branches), teamMap: structuredClone(version.teamMap), milestoneGraph: structuredClone(version.milestoneGraph), baseVersion: version.version };
};
/** What Settings edits and draws for a template; the template-run chart test compares activities with it. */
export const draftOf = (template, state) => {
    const draft = rawDraftOf(template);
    const stepTeams = draft.kind === "standard" ? presetWorkflowStepTeams(state, draft.steps, draft.teamMap?.stepTeams) : draft.teamMap?.stepTeams ?? {};
    return { ...draft, teamExecution: "dependencies", steps: draft.steps, milestoneGraph: draft.milestoneGraph ?? createWorkflowMilestoneGraph(draft.steps, stepTeams), teamMap: { version: 1, workflowId: template.id, stepTeams } };
};
const templateName = (template) => template.draft?.name ?? template.versions[template.versions.length - 1]?.name ?? "Untitled workflow";
export default function WorkflowLibrary() {
    const { state, tryDispatch } = useStore();
    const templates = getWorkflowTemplates(state);
    // Selecting a task opens Details explicitly; background draft saves never reopen the generic Ask. The side panel no
    // longer steps aside here: it stays on every page (Juanxi, 2026-12-02) and > still hides it.
    const [selected, setSelected] = useState(state.org.defaultWorkflowTemplateId ?? STANDARD_WORKFLOW_TEMPLATE_ID);
    const flush = useRef(() => true);
    const [error, setError] = useState("");
    const template = templates.find(item => item.id === selected) ?? templates[0];
    const preset = templates.find(item => item.id === STANDARD_WORKFLOW_TEMPLATE_ID);
    const own = templates.filter(item => item.id !== STANDARD_WORKFLOW_TEMPLATE_ID);
    const defaultId = state.org.defaultWorkflowTemplateId ?? STANDARD_WORKFLOW_TEMPLATE_ID;
    const latest = template?.versions[template.versions.length - 1];
    const create = () => {
        if (!flush.current())
            return;
        const id = crypto.randomUUID();
        if (!tryDispatch({ type: "newWorkflowTemplate", id, name: "Untitled workflow" })) {
            setError("Could not create. Try again.");
            return;
        }
        setSelected(id);
        setError("");
    };
    const copyPreset = () => {
        if (!flush.current())
            return;
        const id = crypto.randomUUID();
        const name = `${preset ? templateName(preset) : "Speaker series"} copy`;
        if (!tryDispatch({ type: "duplicateWorkflowTemplate", sourceId: STANDARD_WORKFLOW_TEMPLATE_ID, id, name })) {
            setError("Could not copy the preset. Try again.");
            return;
        }
        setSelected(id);
        setError("");
    };
    const option = (item) => _jsxs("option", { value: item.id, children: [templateName(item), item.draft ? " · Draft" : ""] }, item.id);
    return _jsxs("section", { className: "form-stack wfl-root", "data-testid": "workflow-settings", children: [_jsxs("header", { className: "wfl-header", children: [_jsx("h2", { children: "Workflow templates" }), _jsxs("label", { className: "wfl-picker", children: [_jsx("span", { className: "sr-only", children: "Saved workflow" }), _jsxs("select", { "aria-label": "Saved workflow", value: template?.id ?? "", onChange: e => { if (flush.current()) {
                                    setSelected(e.target.value);
                                    setError("");
                                } }, children: [preset && _jsx("optgroup", { label: "Platypus preset", children: option(preset) }), !!own.length && _jsx("optgroup", { label: "Your organization", children: own.map(option) })] })] }), template && _jsxs("ul", { className: "wfl-badges", "aria-label": "Template status", children: [template.id === STANDARD_WORKFLOW_TEMPLATE_ID && _jsx("li", { className: "tag accent", children: "Preset" }), template.id === defaultId && _jsx("li", { className: "tag good", children: "Default" }), template.draft && _jsx("li", { className: "tag warn", children: "Draft" }), _jsx("li", { className: "tag", children: latest ? `Version ${latest.version}` : "Unpublished" })] }), _jsx("div", { className: "wfl-header-end", children: _jsx(MenuButton, { label: "New workflow", items: [{ label: "Blank workflow", onSelect: create }, { label: "Copy of preset", onSelect: copyPreset, disabled: !preset }] }) })] }), error && _jsx("p", { role: "alert", children: error }), template && _jsx(TemplateEditor, { template: template, flush: flush, onDuplicate: id => setSelected(id) }, template.id)] });
}
function TemplateEditor({ template, onDuplicate, flush }) {
    const { state, tryDispatch, persistenceFailed, getState } = useStore();
    const [draft, setDraft] = useState(() => draftOf(template, state));
    const [status, setStatus] = useState("");
    const [error, setError] = useState("");
    // A failed autosave offers Retry saving next to the message (drafts save themselves; there is no Save draft button).
    const [saveFailed, setSaveFailed] = useState(false);
    // Bumped when the draft is reloaded from the store, so the builder starts with a fresh Undo history.
    const [revision, setRevision] = useState(0);
    const [confirming, setConfirming] = useState(null);
    // After Discard draft / Restore preset the reloaded editor content is not an edit: autosave must not write it back.
    const reloaded = useRef(null);
    const saved = rawDraftOf(template);
    const draftJson = JSON.stringify(draft);
    const pending = draftJson !== JSON.stringify(saved) && draftJson !== reloaded.current;
    const save = (value = draft) => {
        const fresh = getWorkflowTemplates(getState()).find(item => item.id === template.id);
        if (fresh && JSON.stringify(value) === JSON.stringify(rawDraftOf(fresh)))
            return true;
        if (reloaded.current !== null && JSON.stringify(value) === reloaded.current)
            return true;
        if (!tryDispatch({ type: "saveWorkflowTemplateDraft", id: template.id, draft: value })) {
            setError("Could not save. Your draft is kept here.");
            setSaveFailed(true);
            return false;
        }
        reloaded.current = null;
        setStatus("Draft saved");
        setError("");
        setSaveFailed(false);
        return true;
    };
    flush.current = save;
    const lastSave = useRef(save);
    lastSave.current = save;
    useEffect(() => () => { lastSave.current(); }, []);
    useEffect(() => {
        if (!pending)
            return;
        const timer = setTimeout(() => save(), 500);
        return () => clearTimeout(timer);
    }, [JSON.stringify(draft), pending]);
    // Save the latest controlled draft before switching templates or leaving Settings.
    // A failed save stays visible, with Retry saving.
    useEffect(() => {
        const warn = (event) => { if (pending || persistenceFailed) {
            event.preventDefault();
            event.returnValue = "";
        } };
        window.addEventListener("beforeunload", warn);
        return () => window.removeEventListener("beforeunload", warn);
    }, [pending, persistenceFailed]);
    // Rail details refresh the library. A stable callback prevents the child effect feeding that context forever.
    const update = useCallback((steps, branches, stepTeams = draft.teamMap?.stepTeams ?? {}, milestoneGraph) => {
        setDraft({ ...draft, teamExecution: "dependencies", steps, branches, milestoneGraph, teamMap: { version: 1, workflowId: template.id, stepTeams } });
    }, [draft, template.id]);
    const groupRoles = () => {
        const mappings = { ...draft.teamMap?.stepTeams };
        const legal = new Set((state.org.workflowTeams ?? []).map(team => team.id));
        const roleTeam = (step) => step.ownerRoleId ? state.org.workflowRoleTeams?.[step.ownerRoleId] : undefined;
        const graph = draft.milestoneGraph;
        const teamBranches = graph?.teamBranches.map(branch => {
            const candidates = new Set(branch.stepIds.map(key => draft.steps.find(step => step.key === key)).filter((step) => !!step).map(roleTeam).filter((id) => !!id && legal.has(id)));
            const teamId = legal.has(branch.teamId) ? branch.teamId : candidates.size === 1 ? [...candidates][0] : branch.teamId;
            for (const key of branch.stepIds) {
                if (teamId)
                    mappings[key] = teamId;
                else
                    delete mappings[key];
            }
            return { ...branch, teamId };
        });
        const routed = new Set(teamBranches?.flatMap(branch => branch.stepIds) ?? []);
        for (const step of draft.steps) {
            const id = roleTeam(step);
            if (!routed.has(step.key) && !legal.has(mappings[step.key]) && id && legal.has(id))
                mappings[step.key] = id;
        }
        setDraft({ ...draft, ...(graph ? { milestoneGraph: { ...graph, teamBranches: teamBranches } } : {}), teamMap: { version: 1, workflowId: template.id, stepTeams: mappings } });
        setStatus("Role teams applied where one team owns the branch. Choose any remaining branch teams in Flow.");
    };
    const latest = template.versions[template.versions.length - 1];
    const saveVersion = () => {
        if (!save())
            return;
        const fresh = getWorkflowTemplates(getState()).find(item => item.id === template.id);
        if (!fresh.draft && fresh.versions.length) {
            setStatus(`Version ${fresh.versions[fresh.versions.length - 1].version} saved`);
            setError("");
            return;
        }
        const problem = workflowTemplatePublishError(getState(), template.id);
        if (problem) {
            setError(problem);
            return;
        }
        if (!tryDispatch({ type: "publishWorkflowTemplate", id: template.id })) {
            setError("Could not save version. Your draft is kept.");
            return;
        }
        const entry = getWorkflowTemplates(getState()).find(item => item.id === template.id);
        setDraft(draftOf(entry, getState()));
        setStatus(`Version ${entry.versions[entry.versions.length - 1].version} saved`);
        setError("");
    };
    const duplicate = () => {
        if (!save())
            return;
        const id = crypto.randomUUID();
        if (tryDispatch({ type: "duplicateWorkflowTemplate", sourceId: template.id, id, name: `${draft.name} copy` }))
            onDuplicate(id);
        else
            setError("Could not duplicate. Save your draft and try again.");
    };
    const useByDefault = () => {
        if (tryDispatch({ type: "setDefaultWorkflowTemplate", id: template.id })) {
            setStatus("Default workflow saved");
            setError("");
        }
        else
            setError("Could not set the default.");
    };
    const reload = (message) => {
        const entry = getWorkflowTemplates(getState()).find(item => item.id === template.id);
        if (!entry)
            return;
        const next = draftOf(entry, getState());
        reloaded.current = JSON.stringify(next);
        setDraft(next);
        setRevision(value => value + 1);
        setStatus(message);
        setError("");
    };
    const discardDraft = () => {
        setConfirming(null);
        const fresh = getWorkflowTemplates(getState()).find(item => item.id === template.id);
        if (fresh?.draft && !tryDispatch({ type: "discardWorkflowTemplateDraft", id: template.id })) {
            setError("Could not discard the draft. Try again.");
            return;
        }
        reload("Draft discarded");
    };
    const restorePreset = () => {
        setConfirming(null);
        const fresh = getWorkflowTemplates(getState()).find(item => item.id === template.id);
        const base = fresh?.versions[fresh.versions.length - 1]?.version ?? 0;
        const already = JSON.stringify(fresh?.draft) === JSON.stringify(originalWorkflowPreset(getState(), base));
        if (!already && !tryDispatch({ type: "restoreWorkflowPreset", id: template.id })) {
            setError("Could not restore the preset. Try again.");
            return;
        }
        reload("Original preset restored");
    };
    const canDiscard = !!latest && (!!template.draft || pending);
    const isDefault = state.org.defaultWorkflowTemplateId === template.id || (!state.org.defaultWorkflowTemplateId && template.id === STANDARD_WORKFLOW_TEMPLATE_ID);
    return _jsxs("div", { className: "form-stack wfl-editor", "data-testid": "workflow-template-editor", children: [_jsxs("div", { className: "wfl-bar", children: [_jsxs("label", { className: "wfl-name", children: [_jsx("span", { className: "sr-only", children: "Workflow name" }), _jsx("input", { value: draft.name, placeholder: "Untitled workflow", maxLength: 80, onChange: e => setDraft({ ...draft, name: e.target.value }) })] }), _jsx("p", { className: "small muted wfl-autosave", role: "status", children: persistenceFailed ? "Saving failed. Keep this page open and retry." : pending ? "Saving draft…" : status }), _jsxs("div", { className: "wfl-actions", children: [_jsx("button", { type: "button", className: "btn small btn-primary", onClick: saveVersion, children: "Save version" }), _jsx(MenuButton, { label: "Versions", items: [
                                    { label: "Duplicate workflow", onSelect: duplicate },
                                    { label: "Use by default", onSelect: useByDefault, disabled: !latest || isDefault, hint: !latest ? "Save a version first." : isDefault ? "Already the default." : undefined },
                                    ...(state.org.workflowTeams?.length ? [{ label: "Apply role teams", onSelect: groupRoles }] : []),
                                    { label: "Discard draft", onSelect: () => setConfirming("discard"), disabled: !canDiscard, hint: !latest ? "Save a version first." : !canDiscard ? "There is no draft to discard." : `Go back to Version ${latest.version}.` },
                                    ...(template.id === STANDARD_WORKFLOW_TEMPLATE_ID ? [{ label: "Restore Platypus preset", onSelect: () => setConfirming("restore"), hint: "Replace the draft with the original preset." }] : []),
                                ] })] })] }), error && _jsxs("p", { role: "alert", children: [error, saveFailed && _jsxs(_Fragment, { children: [" ", _jsx("button", { type: "button", className: "link", onClick: () => save(), children: "Retry saving" })] })] }), confirming === "discard" && latest && _jsx(ConfirmDialog, { title: "Discard draft", message: `Discard this draft? The editor goes back to Version ${latest.version}. Saved versions and activities are not changed.`, confirmLabel: "Discard draft", onConfirm: discardDraft, onCancel: () => setConfirming(null) }), confirming === "restore" && _jsx(ConfirmDialog, { title: "Restore preset", message: "Restore the original Platypus preset? This replaces the current draft. Saved versions and activities are not changed. Save version to keep it.", confirmLabel: "Restore preset", onConfirm: restorePreset, onCancel: () => setConfirming(null) }), _jsx(WorkflowBuilder, { state: state, steps: draft.steps, branches: draft.branches, stepTeams: draft.teamMap?.stepTeams ?? {}, teams: state.org.workflowTeams ?? [], policy: draft.kind, graph: draft.milestoneGraph, onChange: update }, revision)] });
}
