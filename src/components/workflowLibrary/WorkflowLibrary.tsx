import { useCallback, useContext, useEffect, useRef, useState, type MutableRefObject, type ReactNode } from "react"
import { downloadText, reducer, useStore, type Action } from "../../data/store"
import type { StepTemplate, WorkflowBranch, WorkflowTemplate, WorkflowTemplateDraft, WorkflowMilestoneGraph, WorkflowQuestionSetting, DemoState } from "../../data/types"
import { getWorkflowTemplate, getWorkflowTemplates, hasUnsavedWorkflowChanges, isPresetWorkflowTemplateId, originalWorkflowPreset, publishedWorkflowTemplates, STANDARD_WORKFLOW_TEMPLATE_ID, workflowDraftHead, workflowTemplatePublishError, type WorkflowDraftExpectation } from "../../data/workflowTemplates"
import { WorkflowBuilder } from "../workflowBuilder/WorkflowBuilder"
import { createDisplayMilestoneGraph } from "../../engine/workflowMilestones"
import { presetWorkflowStepTeams } from "../../data/workflowTeamDefaults"
import { MenuButton, type MenuButtonItem } from "./MenuButton"
import { ConfirmDialog } from "./ConfirmDialog"
import "./workflowLibrary.css"
import { sameJson, stableJson } from "../../lib/sameJson"
import { checksum } from "../../lib/localDocs"
import { SettingsDraftRecovery } from "../settings/draftRecovery"
import { SettingsSaves } from "../settings/useSectionSave"
import { eventPresetDraft, eventPresets } from "./eventPresets"
import { usePresetWorkflowTemplates } from "../../data/usePresetWorkflowTemplates"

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
  usePresetWorkflowTemplates()
  const { state, tryDispatch } = useStore()
  const allTemplates = getWorkflowTemplates(state)
  const templates = allTemplates.filter(item => !item.archivedOn)
  const archived = allTemplates.filter(item => item.archivedOn)
  // Selecting a task opens Details explicitly; background draft saves never reopen the generic Ask. The side panel no
  // longer steps aside here: it stays on every page (Juanxi, 2026-12-02) and > still hides it.
  const [selected, setSelected] = useState(state.org.defaultWorkflowTemplateId ?? STANDARD_WORKFLOW_TEMPLATE_ID)
  const flush = useRef<() => boolean>(() => true)
  const [error, setError] = useState("")
  const template = allTemplates.find(item => item.id === selected) ?? templates.find(item => item.id === state.org.defaultWorkflowTemplateId) ?? templates[0]
  const preset = templates.find(item => item.id === STANDARD_WORKFLOW_TEMPLATE_ID)
  // The four "(ASU detailed)" preset workflows (src/data/workflowPresetTemplates.ts) sit with General event.
  const asuPresets = templates.filter(item => isPresetWorkflowTemplateId(item.id))
  const own = templates.filter(item => item.id !== STANDARD_WORKFLOW_TEMPLATE_ID && !isPresetWorkflowTemplateId(item.id))
  const defaultId = state.org.defaultWorkflowTemplateId ?? STANDARD_WORKFLOW_TEMPLATE_ID
  const latest = template?.versions[template.versions.length - 1]
  const create = (preset?: typeof eventPresets[number]) => {
    if (!flush.current()) return
    const id = crypto.randomUUID()
    const draft = preset ? eventPresetDraft(state, id, preset) : undefined
    if (draft === null) { setError("Set up your work groups before using a preset."); return }
    if (!tryDispatch({ type: "newWorkflowTemplate", id, name: draft?.name ?? "Untitled workflow", ...(draft ? { draft } : {}) })) {
      setError("Could not create the workflow. Try again."); return
    }
    setSelected(id); setError("")
  }
  const newWorkflowActions: MenuButtonItem[] = [
    { label: "New workflow", onSelect: () => create() },
    ...eventPresets.map(preset => ({ label: `Use preset: ${preset.name}`, onSelect: () => create(preset), hint: preset.description })),
  ]
  const option = (item: WorkflowTemplate) => <option key={item.id} value={item.id}>{templateName(item)}{item.draft ? " · Draft" : ""}</option>
  const picker = <label className="wfl-picker"><span className="sr-only">Saved workflow</span><select aria-label="Saved workflow" value={template?.id ?? ""} onChange={e => { if (flush.current()) { setSelected(e.target.value); setError("") } }}>
    {(preset || !!asuPresets.length) && <optgroup label="Platypus preset">{preset && option(preset)}{asuPresets.map(option)}</optgroup>}
    {!!own.length && <optgroup label="Your organization">{own.map(option)}</optgroup>}
    {template?.archivedOn && <option value={template.id}>{templateName(template)} · Deleted</option>}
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

type SharedDraftAction = Extract<Action, { type: "saveWorkflowTemplateDraft" | "discardWorkflowTemplateDraft" | "restoreWorkflowPreset" | "restoreWorkflowTemplateVersion" | "archiveWorkflowTemplate" }>
type DraftHead = ReturnType<typeof workflowDraftHead>
type DraftProblem = "conflict" | "retry"

async function expectation(head: DraftHead): Promise<WorkflowDraftExpectation> {
  const digest = head.draft === null ? null : await checksum(stableJson(head.draft))
  if (digest === "") throw new Error("The draft could not be verified.")
  return { version: head.version, digest }
}

function TemplateEditor({ template, archived, picker, badges, onSelect, flush, newWorkflowActions }: { template: WorkflowTemplate; archived: WorkflowTemplate[]; picker: ReactNode; badges: ReactNode; onSelect: (id: string) => void; flush: MutableRefObject<() => boolean>; newWorkflowActions: MenuButtonItem[] }) {
  const { state, serverBacked, tryDispatch, confirmDispatch, persistenceFailed, getState } = useStore()
  const recovery = useContext(SettingsDraftRecovery)
  const saves = useContext(SettingsSaves)
  const recoveryKey = `workflow:${template.id}`
  const [restored] = useState(() => {
    const value = recovery?.read<WorkflowTemplateDraft>(recoveryKey)
    if (!value?.value || !Array.isArray(value.value.steps) || typeof value.value.name !== "string") return null
    return sameJson(value.value, draftOf(template, state)) ? null : value
  })
  const [draft, setDraft] = useState(() => restored?.value ?? draftOf(template, state))
  const [status, setStatus] = useState("")
  const [error, setError] = useState("")
  const [saveFailed, setSaveFailed] = useState(false)
  const [problem, setProblem] = useState<DraftProblem | null>(restored ? "conflict" : null)
  const [savingDraft, setSavingDraft] = useState(false)
  const [recoveryFailed, setRecoveryFailed] = useState(false)
  const [revision, setRevision] = useState(0)
  const [confirming, setConfirming] = useState<"discard" | "restore" | "default" | "delete" | "version" | "reopen" | "replace" | null>(null)
  const [managing, setManaging] = useState(false)
  const [versionToRestore, setVersionToRestore] = useState<number | null>(null)
  const [replacement, setReplacement] = useState("")
  const [savingAction, setSavingAction] = useState(false)
  const [publishing, setPublishing] = useState(false)
  // The editor stays on its acknowledged draft until a write is verified or the member chooses to reopen.
  const baseline = useRef<{ head: DraftHead; editor: WorkflowTemplateDraft } | null>(null)
  baseline.current ??= { head: workflowDraftHead(template), editor: draftOf(template, state) }
  const currentDraft = useRef(draft)
  const currentProblem = useRef(problem)
  const inFlight = useRef<Promise<boolean> | null>(null)
  const overwriteHead = useRef<DraftHead | null>(null)
  const recoveryRevision = useRef(restored?.revision)
  const mounted = useRef(true)
  const openedAs = useRef({ workspace: state.demoLinkKey, person: state.viewerId })
  const currentEditor = () => mounted.current && (!recovery || recovery.current())
    && getState().demoLinkKey === openedAs.current.workspace && getState().viewerId === openedAs.current.person
  // After Discard draft / Restore preset the demo editor's reloaded content is not an edit.
  const reloaded = useRef<string | null>(JSON.stringify(draft))
  const draftJson = JSON.stringify(draft)
  const pending = serverBacked ? !sameJson(draft, baseline.current.editor)
    : draftJson !== JSON.stringify(rawDraftOf(template)) && draftJson !== reloaded.current

  const markProblem = (reason: DraftProblem | null) => {
    currentProblem.current = reason
    setProblem(reason)
    setError(reason === "conflict" ? "The shared workflow changed. Your edits are kept here."
      : reason === "retry" ? "Could not save. Your edits are kept here." : "")
  }
  const clearRecovery = () => {
    if (recoveryRevision.current) recovery?.clear(recoveryKey, recoveryRevision.current)
    recoveryRevision.current = undefined
    setRecoveryFailed(false)
  }
  const replaceEditorDraft = (value: WorkflowTemplateDraft) => {
    currentDraft.current = value
    setDraft(value)
  }
  const edit = (value: WorkflowTemplateDraft) => {
    replaceEditorDraft(value)
    if (!serverBacked) return
    // The last confirmed draft can still become a new edit while a different write is in flight.
    if (!inFlight.current && sameJson(value, baseline.current!.editor)) clearRecovery()
    else {
      const revision = recovery?.stage(recoveryKey, null, value)
      if (revision) recoveryRevision.current = revision
      setRecoveryFailed(!revision)
    }
  }
  const acceptShared = (entry: WorkflowTemplate, value = draftOf(entry, getState())) => {
    baseline.current = { head: workflowDraftHead(entry), editor: value }
    markProblem(null)
  }
  const saveDemo = (value = currentDraft.current) => {
    const fresh = getWorkflowTemplate(getState(), template.id)
    if (fresh && sameJson(value, rawDraftOf(fresh))) return true
    if (reloaded.current !== null && JSON.stringify(value) === reloaded.current) return true
    if (!tryDispatch({ type: "saveWorkflowTemplateDraft", id: template.id, draft: value })) { setError("Could not save. Your draft is kept here."); setSaveFailed(true); return false }
    reloaded.current = null
    setStatus("Draft saved"); setError(""); setSaveFailed(false); return true
  }
  const commitShared = async (action: SharedDraftAction, head = baseline.current!.head, allowUnchanged = false) => {
    if (!currentEditor()) return null
    const before = getState(), saved = getWorkflowTemplate(before, template.id)
    if (!saved || saved.archivedOn || !sameJson(head, workflowDraftHead(saved))) { markProblem("conflict"); return null }
    const proposed = getWorkflowTemplate(reducer(before, action), template.id)
    if (!proposed) { markProblem("retry"); return null }
    if (sameJson(saved, proposed)) {
      if (allowUnchanged || (action.type === "saveWorkflowTemplateDraft" && sameJson(action.draft, saved.draft))) return saved
      markProblem("retry")
      return null
    }
    const expected = await expectation(head)
    if (!currentEditor()) return null
    const accepted = await confirmDispatch({ ...action, expected })
    if (!currentEditor()) return null
    const confirmed = getWorkflowTemplate(getState(), template.id)
    if (!accepted) {
      markProblem(!confirmed || confirmed.archivedOn || !sameJson(head, workflowDraftHead(confirmed)) ? "conflict" : "retry")
      return null
    }
    // A receipt can acknowledge our earlier write and carry a newer snapshot from another editor.
    if (!confirmed || !sameJson(workflowDraftHead(confirmed), workflowDraftHead(proposed)) || confirmed.archivedOn !== proposed.archivedOn) {
      markProblem("conflict")
      return null
    }
    return confirmed
  }
  const saveShared = (value = currentDraft.current, override?: DraftHead): Promise<boolean> => {
    if (inFlight.current) return inFlight.current
    if (!currentEditor() || (currentProblem.current && !override)) return Promise.resolve(false)
    if (!override && sameJson(value, baseline.current!.editor)) return Promise.resolve(true)
    setSavingDraft(true)
    setError("")
    const request = commitShared({ type: "saveWorkflowTemplateDraft", id: template.id, draft: value }, override)
      .then(confirmed => {
        if (!confirmed || !currentEditor()) return false
        const normalized = draftOf(confirmed, getState())
        acceptShared(confirmed, normalized)
        if (sameJson(currentDraft.current, value)) { replaceEditorDraft(normalized); clearRecovery() }
        setStatus("Draft saved")
        return true
      }).catch(() => { if (currentEditor()) markProblem("retry"); return false })
      .finally(() => { inFlight.current = null; if (mounted.current) setSavingDraft(false) })
    inFlight.current = request
    return request
  }
  const flushShared = async () => {
    if (inFlight.current && !await inFlight.current) return false
    return saveShared()
  }
  const save = () => {
    if (!serverBacked) return saveDemo()
    if (inFlight.current || savingAction || publishing || currentProblem.current) return false
    if (sameJson(currentDraft.current, baseline.current!.editor)) return true
    void saveShared()
    return false
  }
  flush.current = save
  const lastSave = useRef(save)
  lastSave.current = save
  useEffect(() => {
    const flushLatest = () => lastSave.current()
    mounted.current = true
    saves?.add(flushLatest)
    return () => {
      if (!serverBacked) flushLatest()
      mounted.current = false
      saves?.delete(flushLatest)
    }
  }, [saves, serverBacked])
  useEffect(() => {
    if (!pending || savingDraft || problem || savingAction || publishing) return
    const timer = setTimeout(() => lastSave.current(), 500)
    return () => clearTimeout(timer)
  }, [draftJson, pending, savingDraft, problem, savingAction, publishing])
  // Browser refresh or close still warns while a draft has not been acknowledged.
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (pending || persistenceFailed || savingDraft || problem) { event.preventDefault(); event.returnValue = "" }
    }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [pending, persistenceFailed, savingDraft, problem])
  // Rail details refresh the library. A stable callback prevents the child effect feeding that context forever.
  const update = useCallback((steps: StepTemplate[], branches?: WorkflowBranch[], stepTeams = draft.teamMap?.stepTeams ?? {}, milestoneGraph?: WorkflowMilestoneGraph, customConditions?: { id: string; label: string }[], eventQuestionSettings?: WorkflowQuestionSetting[]) => {
    const { customConditions: _old, eventQuestionSettings: _settings, ...rest } = draft
    void _old
    void _settings
    edit({ ...rest, ...(customConditions?.length ? { customConditions } : {}), ...(eventQuestionSettings?.length ? { eventQuestionSettings } : {}), steps, branches, milestoneGraph, teamMap: { version: 1, workflowId: template.id, stepTeams } })
  }, [draft, template.id])
  const latest = template.versions[template.versions.length - 1]
  const saveVersion = async () => {
    if (publishing || savingAction || template.archivedOn) return
    setPublishing(true)
    try {
      if (!(serverBacked ? await flushShared() : saveDemo())) return
      const before = getState(), fresh = getWorkflowTemplate(before, template.id)
      if (!fresh || fresh.archivedOn) { setError("This workflow is unavailable."); return }
      if (serverBacked && !sameJson(workflowDraftHead(fresh), baseline.current!.head)) { markProblem("conflict"); return }
      if (!fresh.draft && fresh.versions.length) { setStatus(`Version ${fresh.versions.at(-1)!.version} saved`); setError(""); return }
      const publishProblem = workflowTemplatePublishError(before, template.id)
      if (publishProblem) { setError(publishProblem); return }
      const action = { type: "publishWorkflowTemplate" as const, id: template.id, expectedDraft: fresh.draft }
      const sent = serverBacked ? baseline.current!.editor : currentDraft.current
      const intended = getWorkflowTemplate(reducer(before, action), template.id)
      const accepted = serverBacked ? await confirmDispatch(action) : tryDispatch(action)
      if (!currentEditor()) return
      const entry = getWorkflowTemplate(getState(), template.id)
      if (!entry || !accepted || !intended || entry.draft || !sameJson(entry.versions.at(-1), intended.versions.at(-1)) || entry.archivedOn) {
        if (serverBacked && entry && !sameJson(workflowDraftHead(entry), workflowDraftHead(fresh))) markProblem("conflict")
        else setError("Could not save this version. Your edits are kept here.")
        return
      }
      const savedDraft = draftOf(entry, getState())
      reloaded.current = JSON.stringify(savedDraft)
      if (serverBacked) acceptShared(entry, savedDraft)
      if (sameJson(currentDraft.current, sent)) { replaceEditorDraft(savedDraft); clearRecovery() }
      else edit({ ...currentDraft.current, baseVersion: savedDraft.baseVersion })
      setStatus(`Version ${entry.versions.at(-1)!.version} saved`)
      setError("")
    } catch { if (currentEditor()) setError("Could not save this version. Your edits are kept here.") }
    finally { if (mounted.current) setPublishing(false) }
  }
  const duplicate = async () => {
    if (!(serverBacked ? await flushShared() : saveDemo())) return
    const id = crypto.randomUUID()
    if (tryDispatch({ type: "duplicateWorkflowTemplate", sourceId: template.id, id, name: `${currentDraft.current.name} copy` })) onSelect(id)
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
    if (!(serverBacked ? await flushShared() : saveDemo())) return
    const action = { type: "archiveWorkflowTemplate" as const, id: template.id, ...(replacement ? { replacementId: replacement } : {}) }
    setSavingAction(true)
    try {
      const accepted = serverBacked ? await commitShared(action) : await confirmDispatch(action)
      if (accepted) {
        reloaded.current = JSON.stringify(currentDraft.current)
        clearRecovery()
        onSelect(getState().org.defaultWorkflowTemplateId ?? STANDARD_WORKFLOW_TEMPLATE_ID)
      } else if (!currentProblem.current) setError("Could not delete this workflow. Try again.")
    } catch { if (currentEditor()) setError("Could not delete this workflow. Try again.") }
    finally { if (mounted.current) { setSavingAction(false); setConfirming(null) } }
  }
  const restoreArchived = async (id: string) => {
    if (!(serverBacked ? await flushShared() : saveDemo())) return
    setSavingAction(true)
    const accepted = await confirmDispatch({ type: "restoreArchivedWorkflowTemplate", id })
    setSavingAction(false)
    if (accepted) onSelect(id)
    else setError("Could not restore this workflow. Try again.")
  }
  const reload = (message: string) => {
    const entry = getWorkflowTemplate(getState(), template.id)
    if (!entry || !currentEditor()) return
    const next = draftOf(entry, getState())
    if (serverBacked) acceptShared(entry, next)
    reloaded.current = JSON.stringify(next)
    replaceEditorDraft(next); clearRecovery(); setRevision(value => value + 1); setStatus(message); setError("")
  }
  const offerReplace = () => {
    const entry = getWorkflowTemplate(getState(), template.id)
    if (!entry || entry.archivedOn || workflowDraftHead(entry).version !== currentDraft.current.baseVersion) return
    overwriteHead.current = workflowDraftHead(entry)
    setConfirming("replace")
  }
  const replaceShared = () => {
    setConfirming(null)
    const head = overwriteHead.current
    overwriteHead.current = null
    if (head) void saveShared(currentDraft.current, head)
  }
  const changeDraft = async (action: SharedDraftAction, message: string, already = false) => {
    if (!serverBacked) {
      setConfirming(null)
      if (already || tryDispatch(action)) reload(message)
      else setError("Could not change the draft. Try again.")
      return
    }
    setSavingAction(true)
    try { if (await commitShared(action, undefined, already)) reload(message) }
    catch { if (currentEditor()) markProblem("retry") }
    finally { if (mounted.current) { setSavingAction(false); setConfirming(null) } }
  }
  const discardDraft = () => {
    const fresh = getWorkflowTemplate(getState(), template.id)
    void changeDraft({ type: "discardWorkflowTemplateDraft", id: template.id }, "Draft discarded", !fresh?.draft)
  }
  const restorePreset = () => {
    const fresh = getWorkflowTemplate(getState(), template.id)
    const base = fresh?.versions.at(-1)?.version ?? 0
    const already = sameJson(fresh?.draft, originalWorkflowPreset(getState(), base))
    void changeDraft({ type: "restoreWorkflowPreset", id: template.id }, "Original preset restored", already)
  }
  const restoreVersion = () => {
    if (versionToRestore === null) return
    void changeDraft({ type: "restoreWorkflowTemplateVersion", id: template.id, version: versionToRestore }, `Version ${versionToRestore} restored to draft`)
  }
  const canDiscard = !!latest && (!!template.draft || pending)
  const isDefault = state.org.defaultWorkflowTemplateId === template.id || (!state.org.defaultWorkflowTemplateId && template.id === STANDARD_WORKFLOW_TEMPLATE_ID)
  const eventsUsing = (version?: number) => state.events.filter(item => item.workflowRun?.templateId === template.id && (version === undefined || item.workflowRun.templateVersion === version)).length
  const replacements = publishedWorkflowTemplates(state).filter(item => item.id !== template.id)
  const previewVersion = template.versions.find(item => item.version === versionToRestore)
  return <div className="form-stack wfl-editor" data-testid="workflow-template-editor">
    <header className="wfl-header">
      {picker}
      <label className="wfl-name"><span className="sr-only">Workflow name</span><input value={draft.name} placeholder="Untitled workflow" maxLength={80} onChange={e => edit({ ...draft, name: e.target.value })} disabled={!!template.archivedOn || savingAction} /></label>
      {badges}
      <div className="wfl-actions">
        <MenuButton label="Workflow actions" items={[
          ...newWorkflowActions,
          { label: "Duplicate workflow", onSelect: () => void duplicate() },
          { label: "Use by default", onSelect: () => setConfirming("default"), disabled: !latest || isDefault, hint: !latest ? "Save a version first." : isDefault ? "Already the default." : undefined },
          { label: "Manage versions", icon: <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 14V9a5 5 0 0110 0v5l1.5 1.5h-13zM8.5 17.5a1.6 1.6 0 003 0" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /></svg>, onSelect: () => setManaging(true) },
          { label: "Delete workflow", onSelect: () => { setReplacement(""); setConfirming("delete") }, disabled: template.id === STANDARD_WORKFLOW_TEMPLATE_ID, hint: template.id === STANDARD_WORKFLOW_TEMPLATE_ID ? "General event is the built-in workflow." : undefined },
        ]} />
        <button type="button" className="btn small btn-primary" onClick={() => void saveVersion()} disabled={publishing || savingAction || !!problem || !!template.archivedOn}>{publishing ? "Saving version…" : "Save version"}</button>
      </div>
    </header>
    <p className="save-line wfl-autosave" role="status" hidden={!persistenceFailed && !pending && !savingDraft && !status}>{persistenceFailed ? "Saving failed. Keep this page open and retry." : (pending || savingDraft) && !problem ? "Saving draft…" : status}</p>
    {/* REVIEW §4 save hint: drafts save on their own, but only a saved version reaches new events. With unsaved changes the line
        says so plainly (Juanxi 2026-12-11: events looked different from Settings because the edits were still a draft). */}
    {latest && (hasUnsavedWorkflowChanges(template) || pending)
      ? <p className="small warn-text wfl-save-hint" data-testid="workflow-draft-not-used">New events use the last saved version (Version {latest.version}). The changes shown here are a draft: new events will not use them until you Save version.</p>
      : <p className="small muted wfl-save-hint">New events use the last saved version{latest ? ` (Version ${latest.version})` : ""}{latest ? ". This page shows that version." : ". Save version to use these changes."}</p>}
    {error && !problem && <p role="alert">{error}{saveFailed && <> <button type="button" className="link" onClick={() => save()}>Retry saving</button></>}</p>}
    {recoveryFailed && !problem && <p role="alert">This tab could not keep a recovery copy of your latest edits. <button type="button" className="link" onClick={() => downloadText("platypus-workflow-draft.json", JSON.stringify(currentDraft.current, null, 2))}>Download my edits</button></p>}
    {problem && <div className="form-stack tight">
      <p role="alert">{error || "This tab has edits that have not been saved."}</p>
      <div className="action-row">
        {problem === "retry" && <button type="button" className="btn small" onClick={() => { markProblem(null); void saveShared() }}>Retry saving</button>}
        <button type="button" className="btn small" onClick={() => setConfirming("reopen")}>Open shared draft</button>
        {!template.archivedOn && problem === "conflict" && (latest?.version ?? 0) === draft.baseVersion && <button type="button" className="btn small" disabled={savingDraft} onClick={offerReplace}>Replace shared draft</button>}
        <button type="button" className="btn small" onClick={() => downloadText("platypus-workflow-draft.json", JSON.stringify(currentDraft.current, null, 2))}>Download my edits</button>
      </div>
    </div>}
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
          {recovery?.read(`workflow:${item.id}`) && <button type="button" className="btn small" onClick={() => { if (save()) onSelect(item.id) }}>Open unsaved edits</button>}
        </li>)}</ul>
      </details>}
    </ConfirmDialog>}
    {confirming === "default" && <ConfirmDialog title="Use as default workflow?" message={`New event forms will start with the latest saved version of ${latest?.name ?? draft.name}. Open forms retain their selected version.`} confirmLabel="Set default" confirmDisabled={savingAction} onConfirm={() => void useByDefault()} onCancel={() => { if (!savingAction) setConfirming(null) }} />}
    {confirming === "delete" && <ConfirmDialog title="Delete workflow?" message={`Remove ${draft.name || "this workflow"} from new event choices? Existing events keep their saved version. You can restore it in Manage versions.`} confirmLabel="Delete workflow" danger confirmDisabled={savingAction || (isDefault && !replacement)} onConfirm={() => void archive()} onCancel={() => { if (!savingAction) setConfirming(null) }}>
      {isDefault && <label>Replacement default<select aria-label="Replacement default" value={replacement} onChange={event => setReplacement(event.target.value)}>
        <option value="">Choose a saved workflow</option>{replacements.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>}
    </ConfirmDialog>}
    {confirming === "version" && <ConfirmDialog title="Restore version to draft?" message={`Version ${versionToRestore} will replace your current draft. Save it as a new version when ready.`} confirmLabel="Restore to draft" confirmDisabled={savingDraft || savingAction} onConfirm={restoreVersion} onCancel={() => { if (!savingAction) setConfirming(null) }} />}
    {confirming === "discard" && latest && <ConfirmDialog title="Discard draft" message={`Discard this draft? The editor goes back to Version ${latest.version}. Saved versions and activities are not changed.`} confirmLabel="Discard draft" confirmDisabled={savingDraft || savingAction} onConfirm={discardDraft} onCancel={() => { if (!savingAction) setConfirming(null) }} />}
    {confirming === "restore" && <ConfirmDialog title="Restore preset" message="Restore the original Platypus preset? This replaces the current draft. Saved versions and activities are not changed. Save version to keep it." confirmLabel="Restore preset" confirmDisabled={savingDraft || savingAction} onConfirm={restorePreset} onCancel={() => { if (!savingAction) setConfirming(null) }} />}
    {confirming === "reopen" && <ConfirmDialog title="Open shared draft?" message="Your unsaved edits will be discarded. Download a copy first if you want to keep them." confirmLabel="Open shared draft" onConfirm={() => { setConfirming(null); reload("Shared draft opened") }} onCancel={() => setConfirming(null)} />}
    {confirming === "replace" && <ConfirmDialog title="Replace shared draft?" message="Your edits will replace the current shared draft if it has not changed again. Published versions are kept." confirmLabel="Replace shared draft" onConfirm={replaceShared} onCancel={() => setConfirming(null)} />}
    {/* No templateName: the header above already names the workflow, so the builder shows only its task count. */}
    {!template.archivedOn && <WorkflowBuilder defaultGroups key={revision} state={state} steps={draft.steps} branches={draft.branches} stepTeams={draft.teamMap?.stepTeams ?? {}} teams={state.org.workflowTeams ?? []} policy={draft.kind} graph={draft.milestoneGraph} customConditions={draft.customConditions ?? []} eventQuestionSettings={draft.eventQuestionSettings} onChange={update} />}
  </div>
}
