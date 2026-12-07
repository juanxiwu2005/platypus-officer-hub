import { useCallback, useEffect, useRef, useState, type MutableRefObject, type ReactNode } from "react"
import { useStore } from "../../data/store"
import type { StepTemplate, WorkflowBranch, WorkflowTemplate, WorkflowTemplateDraft, WorkflowMilestoneGraph, WorkflowQuestionSetting, DemoState } from "../../data/types"
import { getWorkflowTemplates, originalWorkflowPreset, publishedWorkflowTemplates, STANDARD_WORKFLOW_TEMPLATE_ID, workflowTemplatePublishError } from "../../data/workflowTemplates"
import { WorkflowBuilder } from "../workflowBuilder/WorkflowBuilder"
import { createDisplayMilestoneGraph } from "../../engine/workflowMilestones"
import { presetWorkflowStepTeams } from "../../data/workflowTeamDefaults"
import { MenuButton, type MenuButtonItem } from "./MenuButton"
import { ConfirmDialog } from "./ConfirmDialog"
import "./workflowLibrary.css"
import { sameJson } from "../../lib/sameJson"

const rawDraftOf = (template: WorkflowTemplate): WorkflowTemplateDraft => {
  if (template.draft) return structuredClone(template.draft)
  const { version: baseVersion, savedOn: _savedOn, ...definition } = template.versions[template.versions.length - 1]
  return { ...structuredClone(definition), baseVersion }
}

/** What Settings edits and draws for a template; the template-run chart test compares activities with it. */
export const draftOf = (template: WorkflowTemplate, state: DemoState): WorkflowTemplateDraft => {
  const draft = rawDraftOf(template)
  const stepTeams = draft.kind === "standard" ? presetWorkflowStepTeams(state, draft.steps, draft.teamMap?.stepTeams) : draft.teamMap?.stepTeams ?? {}
  return { ...draft, teamExecution: draft.teamExecution ?? "dependencies", milestoneGraph: draft.milestoneGraph ?? createDisplayMilestoneGraph(draft.steps, stepTeams), teamMap: { version: 1, workflowId: template.id, stepTeams } }
}

const templateName = (template: WorkflowTemplate) => template.draft?.name ?? template.versions[template.versions.length - 1]?.name ?? "Untitled workflow"

export default function WorkflowLibrary() {
  const { state, tryDispatch } = useStore()
  const allTemplates = getWorkflowTemplates(state)
  const templates = allTemplates.filter(item => !item.archivedOn)
  const archived = allTemplates.filter(item => item.archivedOn)
  // Selecting a task opens Details explicitly; background draft saves never reopen the generic Ask. The side panel no
  // longer steps aside here: it stays on every page (Juanxi, 2026-12-02) and > still hides it.
  const [selected, setSelected] = useState(state.org.defaultWorkflowTemplateId ?? STANDARD_WORKFLOW_TEMPLATE_ID)
  const flush = useRef<() => boolean>(() => true)
  const [error, setError] = useState("")
  const template = templates.find(item => item.id === selected) ?? templates.find(item => item.id === state.org.defaultWorkflowTemplateId) ?? templates[0]
  const preset = templates.find(item => item.id === STANDARD_WORKFLOW_TEMPLATE_ID)
  const own = templates.filter(item => item.id !== STANDARD_WORKFLOW_TEMPLATE_ID)
  const defaultId = state.org.defaultWorkflowTemplateId ?? STANDARD_WORKFLOW_TEMPLATE_ID
  const latest = template?.versions[template.versions.length - 1]
  const create = () => {
    if (!flush.current()) return
    const id = crypto.randomUUID()
    if (!tryDispatch({ type: "newWorkflowTemplate", id, name: "Untitled workflow" })) { setError("Could not create. Try again."); return }
    setSelected(id); setError("")
  }
  const newWorkflowActions: MenuButtonItem[] = [{ label: "New workflow", onSelect: create }]
  const option = (item: WorkflowTemplate) => <option key={item.id} value={item.id}>{templateName(item)}{item.draft ? " · Draft" : ""}</option>
  const picker = <label className="wfl-picker"><span className="sr-only">Saved workflow</span><select aria-label="Saved workflow" value={template?.id ?? ""} onChange={e => { if (flush.current()) { setSelected(e.target.value); setError("") } }}>
    {preset && <optgroup label="Platypus preset">{option(preset)}</optgroup>}
    {!!own.length && <optgroup label="Your organization">{own.map(option)}</optgroup>}
  </select></label>
  const badges = template && <ul className="wfl-badges" aria-label="Template status">
    {template.id === STANDARD_WORKFLOW_TEMPLATE_ID && <li className="tag accent">Preset</li>}
    {template.id === defaultId && <li className="tag good">Default</li>}
    {template.draft && <li className="tag warn">Draft</li>}
    <li className="tag">{latest ? `Version ${latest.version}` : "Unpublished"}</li>
  </ul>
  return <section className="form-stack wfl-root" data-testid="workflow-settings" aria-labelledby="wfl-heading">
    <h3 id="wfl-heading" className="st-subhead">Workflow templates</h3>
    {error && <p role="alert">{error}</p>}
    {template
      ? <TemplateEditor key={template.id} template={template} archived={archived} picker={picker} badges={badges} flush={flush} newWorkflowActions={newWorkflowActions} onSelect={setSelected} />
      : <div className="wfl-header"><MenuButton label="Workflow actions" items={newWorkflowActions} /></div>}
  </section>
}

function TemplateEditor({ template, archived, picker, badges, onSelect, flush, newWorkflowActions }: { template: WorkflowTemplate; archived: WorkflowTemplate[]; picker: ReactNode; badges: ReactNode; onSelect: (id: string) => void; flush: MutableRefObject<() => boolean>; newWorkflowActions: MenuButtonItem[] }) {
  const { state, serverBacked, tryDispatch, confirmDispatch, persistenceFailed, getState } = useStore()
  const [draft, setDraft] = useState(() => draftOf(template, state))
  const [status, setStatus] = useState("")
  const [error, setError] = useState("")
  // A failed autosave offers Retry saving next to the message (drafts save themselves; there is no Save draft button).
  const [saveFailed, setSaveFailed] = useState(false)
  // Bumped when the draft is reloaded from the store, so the builder starts with a fresh Undo history.
  const [revision, setRevision] = useState(0)
  const [confirming, setConfirming] = useState<"discard" | "restore" | "default" | "delete" | "version" | null>(null)
  const [managing, setManaging] = useState(false)
  const [versionToRestore, setVersionToRestore] = useState<number | null>(null)
  const [replacement, setReplacement] = useState("")
  const [savingAction, setSavingAction] = useState(false)
  const [publishing, setPublishing] = useState(false)
  // After Discard draft / Restore preset the reloaded editor content is not an edit: autosave must not write it back.
  const reloaded = useRef<string | null>(JSON.stringify(draft))
  const saved = rawDraftOf(template)
  const draftJson = JSON.stringify(draft)
  const pending = draftJson !== JSON.stringify(saved) && draftJson !== reloaded.current
  const save = (value = draft) => {
    const fresh = getWorkflowTemplates(getState()).find(item => item.id === template.id)
    if (fresh && sameJson(value, rawDraftOf(fresh))) return true
    if (reloaded.current !== null && JSON.stringify(value) === reloaded.current) return true
    if (!tryDispatch({ type: "saveWorkflowTemplateDraft", id: template.id, draft: value })) { setError("Could not save. Your draft is kept here."); setSaveFailed(true); return false }
    reloaded.current = null
    setStatus("Draft saved"); setError(""); setSaveFailed(false); return true
  }
  flush.current = save
  const lastSave = useRef(save)
  lastSave.current = save
  useEffect(() => () => { lastSave.current() }, [])
  useEffect(() => {
    if (!pending) return
    const timer = setTimeout(() => save(), 500)
    return () => clearTimeout(timer)
  }, [JSON.stringify(draft), pending])
  // Save the latest controlled draft before switching templates or leaving Settings.
  // A failed save stays visible, with Retry saving.
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => { if (pending || persistenceFailed) { event.preventDefault(); event.returnValue = "" } }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [pending, persistenceFailed])
  // Rail details refresh the library. A stable callback prevents the child effect feeding that context forever.
  const update = useCallback((steps: StepTemplate[], branches?: WorkflowBranch[], stepTeams = draft.teamMap?.stepTeams ?? {}, milestoneGraph?: WorkflowMilestoneGraph, customConditions?: { id: string; label: string }[], eventQuestionSettings?: WorkflowQuestionSetting[]) => {
    const { customConditions: _old, eventQuestionSettings: _settings, ...rest } = draft
    void _old
    void _settings
    setDraft({ ...rest, ...(customConditions?.length ? { customConditions } : {}), ...(eventQuestionSettings?.length ? { eventQuestionSettings } : {}), steps, branches, milestoneGraph, teamMap: { version: 1, workflowId: template.id, stepTeams } })
  }, [draft, template.id])
  const latest = template.versions[template.versions.length - 1]
  const saveVersion = () => {
    if (publishing) return
    const before = getWorkflowTemplates(getState()).find(item => item.id === template.id)
    if (!before || before.archivedOn) { setError("This workflow is unavailable."); return }
    if (serverBacked && reloaded.current === draftJson && !sameJson(draft, draftOf(before, getState()))) {
      setError("The shared draft changed since you opened it. Reopen this workflow to review it.")
      return
    }
    if (!save()) return
    const fresh = getWorkflowTemplates(getState()).find(item => item.id === template.id)
    if (!fresh) { setError("This workflow is unavailable."); return }
    if (!fresh.draft && fresh.versions.length) { setStatus(`Version ${fresh.versions[fresh.versions.length - 1].version} saved`); setError(""); return }
    const problem = workflowTemplatePublishError(getState(), template.id)
    if (problem) { setError(problem); return }
    const action = { type: "publishWorkflowTemplate" as const, id: template.id, expectedDraft: fresh.draft }
    const finish = (saved: boolean) => {
      setPublishing(false)
      const entry = getWorkflowTemplates(getState()).find(item => item.id === template.id)
      if (!saved || !entry?.versions.length) { setError("Could not save this version. The shared draft may have changed. Your edits are kept here."); return }
      const savedDraft = draftOf(entry, getState())
      reloaded.current = JSON.stringify(savedDraft)
      setDraft(current => sameJson(current, draft) ? savedDraft : { ...current, baseVersion: savedDraft.baseVersion })
      setStatus(`Version ${entry.versions[entry.versions.length - 1].version} saved`)
      setError("")
    }
    if (serverBacked) {
      setPublishing(true)
      void confirmDispatch(action).then(finish, () => finish(false))
    } else finish(tryDispatch(action))
  }
  const duplicate = () => {
    if (!save()) return
    const id = crypto.randomUUID()
    if (tryDispatch({ type: "duplicateWorkflowTemplate", sourceId: template.id, id, name: `${draft.name} copy` })) onSelect(id)
    else setError("Could not duplicate. Save your draft and try again.")
  }
  const useByDefault = async () => {
    setSavingAction(true)
    const accepted = await confirmDispatch({ type: "setDefaultWorkflowTemplate", id: template.id })
    setSavingAction(false)
    setConfirming(null)
    if (accepted) { setStatus("Default workflow saved"); setError("") }
    else setError("Could not set the default.")
  }
  const archive = async () => {
    if (!save()) return
    setSavingAction(true)
    const accepted = await confirmDispatch({ type: "archiveWorkflowTemplate", id: template.id, ...(replacement ? { replacementId: replacement } : {}) })
    setSavingAction(false)
    setConfirming(null)
    if (accepted) {
      // The editor may unmount immediately after the confirmed update.
      reloaded.current = JSON.stringify(draft)
      onSelect(getState().org.defaultWorkflowTemplateId ?? STANDARD_WORKFLOW_TEMPLATE_ID)
    } else setError("Could not delete this workflow. Try again.")
  }
  const restoreArchived = async (id: string) => {
    if (!save()) return
    setSavingAction(true)
    const accepted = await confirmDispatch({ type: "restoreArchivedWorkflowTemplate", id })
    setSavingAction(false)
    if (accepted) onSelect(id)
    else setError("Could not restore this workflow. Try again.")
  }
  const reload = (message: string) => {
    const entry = getWorkflowTemplates(getState()).find(item => item.id === template.id)
    if (!entry) return
    const next = draftOf(entry, getState())
    reloaded.current = JSON.stringify(next)
    setDraft(next); setRevision(value => value + 1); setStatus(message); setError("")
  }
  const discardDraft = () => {
    setConfirming(null)
    const fresh = getWorkflowTemplates(getState()).find(item => item.id === template.id)
    if (fresh?.draft && !tryDispatch({ type: "discardWorkflowTemplateDraft", id: template.id })) { setError("Could not discard the draft. Try again."); return }
    reload("Draft discarded")
  }
  const restorePreset = () => {
    setConfirming(null)
    const fresh = getWorkflowTemplates(getState()).find(item => item.id === template.id)
    const base = fresh?.versions[fresh.versions.length - 1]?.version ?? 0
    const already = sameJson(fresh?.draft, originalWorkflowPreset(getState(), base))
    if (!already && !tryDispatch({ type: "restoreWorkflowPreset", id: template.id })) { setError("Could not restore the preset. Try again."); return }
    reload("Original preset restored")
  }
  const restoreVersion = () => {
    setConfirming(null)
    if (versionToRestore === null) return
    if (!tryDispatch({ type: "restoreWorkflowTemplateVersion", id: template.id, version: versionToRestore })) { setError("Could not restore this version to a draft."); return }
    reload(`Version ${versionToRestore} restored to draft`)
  }
  const canDiscard = !!latest && (!!template.draft || pending)
  const isDefault = state.org.defaultWorkflowTemplateId === template.id || (!state.org.defaultWorkflowTemplateId && template.id === STANDARD_WORKFLOW_TEMPLATE_ID)
  const eventsUsing = (version?: number) => state.events.filter(item => item.workflowRun?.templateId === template.id && (version === undefined || item.workflowRun.templateVersion === version)).length
  const replacements = publishedWorkflowTemplates(state).filter(item => item.id !== template.id)
  const previewVersion = template.versions.find(item => item.version === versionToRestore)
  return <div className="form-stack wfl-editor" data-testid="workflow-template-editor">
    <header className="wfl-header">
      {picker}
      <div className="wfl-actions">
        <MenuButton label="Workflow actions" items={[
          ...newWorkflowActions,
          { label: "Duplicate workflow", onSelect: duplicate },
          { label: "Use by default", onSelect: () => setConfirming("default"), disabled: !latest || isDefault, hint: !latest ? "Save a version first." : isDefault ? "Already the default." : undefined },
          { label: "Manage versions", icon: <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 14V9a5 5 0 0110 0v5l1.5 1.5h-13zM8.5 17.5a1.6 1.6 0 003 0" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /></svg>, onSelect: () => setManaging(true) },
          { label: "Delete workflow", onSelect: () => { setReplacement(""); setConfirming("delete") }, disabled: template.id === STANDARD_WORKFLOW_TEMPLATE_ID, hint: template.id === STANDARD_WORKFLOW_TEMPLATE_ID ? "General event is the built-in workflow." : undefined },
        ]} />
        <button type="button" className="btn small btn-primary" onClick={saveVersion} disabled={publishing}>{publishing ? "Saving version…" : "Save version"}</button>
      </div>
    </header>
    <div className="wfl-bar">
      <label className="wfl-name"><span className="sr-only">Workflow name</span><input value={draft.name} placeholder="Untitled workflow" maxLength={80} onChange={e => setDraft({ ...draft, name: e.target.value })} /></label>
      {badges}
      <p className="save-line wfl-autosave" role="status">{persistenceFailed ? "Saving failed. Keep this page open and retry." : pending ? "Saving draft…" : status}</p>
    </div>
    {/* REVIEW §4 save hint: drafts save on their own, but only a saved version reaches new events. */}
    <p className="small muted wfl-save-hint">New events use the last saved version{latest ? ` (Version ${latest.version})` : ""}. Save version to use these changes.</p>
    {error && <p role="alert">{error}{saveFailed && <> <button type="button" className="link" onClick={() => save()}>Retry saving</button></>}</p>}
    {managing && <ConfirmDialog title="Manage versions" cancelLabel="Close versions" wide onCancel={() => setManaging(false)}>
      <p className="small muted">{canDiscard ? "Draft in progress" : "No draft"} · {isDefault ? "Default workflow" : "Available to choose"} · Used by {eventsUsing()} {eventsUsing() === 1 ? "event" : "events"}</p>
      {template.versions.length > 0 && <ul className="wfl-version-list">
        {[...template.versions].reverse().map(version => <li className="wfl-version-row" key={version.version}>
          <span><strong>Version {version.version}</strong> · {version.savedOn} · {eventsUsing(version.version)} {eventsUsing(version.version) === 1 ? "event" : "events"}{latest?.version === version.version ? " · Current" : ""}</span>
          <button type="button" className="btn small" aria-pressed={versionToRestore === version.version} onClick={() => setVersionToRestore(old => old === version.version ? null : version.version)}>Preview version {version.version}</button>
        </li>)}
      </ul>}
      {previewVersion && <section className="form-stack tight" aria-label={`Preview version ${previewVersion.version}`}>
        <strong>{previewVersion.name} · {previewVersion.steps.length} tasks</strong>
        <ul className="wfl-version-preview">{previewVersion.steps.map(step => <li key={step.key}>{step.title}</li>)}</ul>
        <button type="button" className="btn small" onClick={() => setConfirming("version")}>Restore version {previewVersion.version} to draft</button>
      </section>}
      <div className="action-row">
        {canDiscard && <button type="button" className="btn small" onClick={() => setConfirming("discard")}>Discard draft</button>}
        {template.id === STANDARD_WORKFLOW_TEMPLATE_ID && <button type="button" className="btn small" onClick={() => setConfirming("restore")}>Restore Platypus preset</button>}
      </div>
      {!!archived.length && <details>
        <summary>Deleted workflows ({archived.length})</summary>
        <ul className="wfl-version-list">{archived.map(item => <li key={item.id} className="wfl-version-row"><span>{templateName(item)}</span>
          <button type="button" className="btn small" aria-label={`Restore ${templateName(item)}`} disabled={savingAction} onClick={() => void restoreArchived(item.id)}>Restore</button>
        </li>)}</ul>
      </details>}
    </ConfirmDialog>}
    {confirming === "default" && <ConfirmDialog title="Use as default workflow?" message={`New event forms will start with the latest saved version of ${latest?.name ?? draft.name}. Open forms retain their selected version.`} confirmLabel="Set default" confirmDisabled={savingAction} onConfirm={() => void useByDefault()} onCancel={() => { if (!savingAction) setConfirming(null) }} />}
    {confirming === "delete" && <ConfirmDialog title="Delete workflow?" message={`Remove ${draft.name || "this workflow"} from new event choices? Existing events keep their saved version. You can restore it in Manage versions.`} confirmLabel="Delete workflow" danger confirmDisabled={savingAction || (isDefault && !replacement)} onConfirm={() => void archive()} onCancel={() => { if (!savingAction) setConfirming(null) }}>
      {isDefault && <label>Replacement default<select aria-label="Replacement default" value={replacement} onChange={event => setReplacement(event.target.value)}>
        <option value="">Choose a saved workflow</option>{replacements.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>}
    </ConfirmDialog>}
    {confirming === "version" && <ConfirmDialog title="Restore version to draft?" message={`Version ${versionToRestore} will replace your current draft. Save it as a new version when ready.`} confirmLabel="Restore to draft" onConfirm={restoreVersion} onCancel={() => setConfirming(null)} />}
    {confirming === "discard" && latest && <ConfirmDialog title="Discard draft" message={`Discard this draft? The editor goes back to Version ${latest.version}. Saved versions and activities are not changed.`} confirmLabel="Discard draft" onConfirm={discardDraft} onCancel={() => setConfirming(null)} />}
    {confirming === "restore" && <ConfirmDialog title="Restore preset" message="Restore the original Platypus preset? This replaces the current draft. Saved versions and activities are not changed. Save version to keep it." confirmLabel="Restore preset" onConfirm={restorePreset} onCancel={() => setConfirming(null)} />}
    <WorkflowBuilder defaultGroups key={revision} state={state} steps={draft.steps} branches={draft.branches} stepTeams={draft.teamMap?.stepTeams ?? {}} teams={state.org.workflowTeams ?? []} policy={draft.kind} graph={draft.milestoneGraph} templateName={draft.name} customConditions={draft.customConditions ?? []} eventQuestionSettings={draft.eventQuestionSettings} onChange={update} />
  </div>
}
