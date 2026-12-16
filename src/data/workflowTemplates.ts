import type { DemoState, Event, EventDayCount, Node, Role, WorkflowTemplate, WorkflowTemplateContent, WorkflowTemplateDraft, WorkflowTemplateVersion } from "./types"
import { blockedReason, can } from "./capabilities"
import { EVENT_STEPS, buildEventNodes, orgSteps } from "../engine/playbooks"
import { MAX_STEPS, PHASE_LIST, checkWorkflow, withOwners } from "../engine/workflow"
import { DEFAULT_WORKFLOW_BRANCHES, branchOf, isWorkflowCondition, resolveBranches, scopeKey, validateBranchDefinitions } from "../engine/workflowBranches"
import { isAsuStep } from "../engine/workflowPolicy"
import { presetWorkflowStepTeams } from "./workflowTeamDefaults"
import { sequenceTeamSteps, sequenceTeamStepsForDraft } from "../engine/workflowSequence"
import { RULES } from "./rules"
import { createDisplayMilestoneGraph, createWorkflowMilestoneGraph, EVENT_DAY_COUNTS, isEventDayCount, withEventDayCount, workflowMilestoneGraphError, workflowMilestoneSteps } from "../engine/workflowMilestones"
import { withDefaultDeadlineGroups } from "../engine/deadlineGroups"
import { sameJson } from "../lib/sameJson"
import { customConditionsError, workflowQuestionSettingsError } from "../engine/eventQuestions"
import { resolveTeamTaskOwners, withTeamDefaultForUnsetOwners, withTeamDefaultOwners } from "./teamTaskOwner"
import { cleanTemplateRouteLinks } from "./routeDependencyCleanup"

/**
 * The four "(ASU detailed)" preset workflows live in their own chunk (src/data/workflowPresetTemplates.ts) so Today stays
 * within its JavaScript budget. Workflow screens load it (usePresetWorkflowTemplates); once loaded it registers here and
 * getWorkflowTemplates reads the presets in, like the standard template, until the club saves its own copy (same id wins).
 */
export const PRESET_WORKFLOW_TEMPLATE_IDS: readonly string[] = ["preset-social", "preset-showcase", "preset-competition", "preset-trip"]
export const isPresetWorkflowTemplateId = (id: string) => PRESET_WORKFLOW_TEMPLATE_IDS.includes(id)
type PresetWorkflowSource = (s: DemoState) => WorkflowTemplate[]
let presetWorkflowSource: PresetWorkflowSource | undefined
let presetWorkflowLoad: Promise<void> | undefined
const presetWorkflowListeners = new Set<() => void>()
export function registerPresetWorkflowTemplates(source: PresetWorkflowSource): void {
  if (presetWorkflowSource === source) return
  presetWorkflowSource = source
  presetWorkflowListeners.forEach(listener => listener())
}
export const presetWorkflowTemplatesLoaded = (): boolean => !!presetWorkflowSource
export function subscribePresetWorkflowTemplates(listener: () => void): () => void {
  presetWorkflowListeners.add(listener)
  return () => { presetWorkflowListeners.delete(listener) }
}
/** Starts loading the preset chunk once; a failed download can be tried again later. */
export function loadPresetWorkflowTemplates(): Promise<void> {
  presetWorkflowLoad ??= import("./workflowPresetTemplates").then(() => undefined, () => { presetWorkflowLoad = undefined })
  return presetWorkflowLoad
}

/** This built-in identity is scoped by Org.id; user-created templates use generated IDs. */
export const STANDARD_WORKFLOW_TEMPLATE_ID = "standard-event"
/** The standard template's name (Settings redesign §11.5, Juanxi 2026-12-05). It was "Speaker series" before. */
export const STANDARD_WORKFLOW_TEMPLATE_NAME = "General event"
export const OLD_STANDARD_WORKFLOW_TEMPLATE_NAME = "Speaker series"
export const MAX_WORKFLOW_TEMPLATES = 100

const copy = <T,>(value: T): T => structuredClone(value)
const text = (value: unknown, max: number, empty = false): value is string => typeof value === "string" && (empty || !!value.trim()) && value.length <= max
const contentOf = (value: WorkflowTemplateContent): WorkflowTemplateContent => copy({ name: value.name, ...(value.description !== undefined ? { description: value.description } : {}), kind: value.kind, ...(value.teamExecution ? { teamExecution: value.teamExecution } : {}), steps: value.steps, ...(value.branches ? { branches: value.branches } : {}), ...(value.teamMap ? { teamMap: value.teamMap } : {}), ...(value.milestoneGraph ? { milestoneGraph: value.milestoneGraph } : {}), ...(value.customConditions ? { customConditions: value.customConditions } : {}), ...(value.eventQuestionSettings ? { eventQuestionSettings: value.eventQuestionSettings } : {}) })
const latestVersion = (template: WorkflowTemplate) => template.versions[template.versions.length - 1]
const knownRuleIds = new Set([...RULES.map(rule => rule.id), ...EVENT_STEPS.flatMap(step => step.ruleIds ?? [])])

/**
 * The stored standard template renamed from the old default "Speaker series" to "General event" (§11.5). Only a name that still
 * equals the old default changes; a name the club chose stays, and so do other templates, step ids and the events already made.
 * Run when the browser loads saved data (store.tsx) and before the server applies actions (server/core.ts applyForPerson);
 * getWorkflowTemplates reads through it as well. Returns the same templates when nothing changes.
 */
export function renameOldStandardTemplate(templates: WorkflowTemplate[]): WorkflowTemplate[] {
  const old = (name: string) => name === OLD_STANDARD_WORKFLOW_TEMPLATE_NAME
  const stale = (template: WorkflowTemplate) => template.id === STANDARD_WORKFLOW_TEMPLATE_ID && (template.versions.some(version => old(version.name)) || (template.draft !== undefined && old(template.draft.name)))
  if (!templates.some(stale)) return templates
  return templates.map(template => !stale(template) ? template : {
    ...template,
    versions: template.versions.map(version => old(version.name) ? { ...version, name: STANDARD_WORKFLOW_TEMPLATE_NAME } : version),
    ...(template.draft !== undefined && old(template.draft.name) ? { draft: { ...template.draft, name: STANDARD_WORKFLOW_TEMPLATE_NAME } } : {}),
  })
}
/**
 * The Platypus preset's tasks follow the team lead (Juanxi 2026-12-12, "switch them all to the team lead"): in the standard template's
 * saved versions and draft, every task on a team drops its fixed owner and gets the Team lead picked for that team when an event is
 * created. Only a team that does not come from the owner counts (the saved team map, else the preset team of an original task), so the
 * task keeps its team once the owner is gone; a task with no such team keeps its owner. Idempotent; custom templates, other templates
 * and existing events (their own copy) are not touched. Run where the rename above runs (store.tsx load, server/core.ts applyForPerson)
 * and read through by getWorkflowTemplates, so the browser and the server always see, and digest, the same draft.
 * Returns the same templates when nothing changes.
 */
export function presetTasksFollowTeamLeads(s: DemoState, templates: WorkflowTemplate[]): WorkflowTemplate[] {
  const follow = <T extends WorkflowTemplateContent>(content: T): T => {
    if (content.kind !== "standard" || content.steps.every(step => step.teamDefaultOwner && !step.ownerRoleId)) return content
    const ownTeams = presetWorkflowStepTeams(s, content.steps.map(step => ({ ...step, ownerRoleId: null })), content.teamMap?.stepTeams)
    const steps = withTeamDefaultOwners(content.steps, ownTeams)
    return steps === content.steps ? content : { ...content, steps }
  }
  let changed = false
  const next = templates.map(template => {
    if (template.id !== STANDARD_WORKFLOW_TEMPLATE_ID) return template
    const versions = template.versions.map(follow), draft = template.draft && follow(template.draft)
    if (draft === template.draft && versions.every((version, i) => version === template.versions[i])) return template
    changed = true
    return { ...template, versions, ...(draft ? { draft } : {}) }
  })
  return changed ? next : templates
}
/** The rename and the preset's team-lead owners on a whole club; the same object when nothing changes. Run after the team migration. */
export function withStandardTemplateName(s: DemoState): DemoState {
  const templates = s.org.workflowTemplates
  if (!templates) return s
  const renamed = presetTasksFollowTeamLeads(s, renameOldStandardTemplate(templates))
  return renamed === templates ? s : { ...s, org: { ...s.org, workflowTemplates: renamed } }
}

/** Read compatibility only: opening Settings must not mutate data or recreate existing event tasks. */
export function getWorkflowTemplates(s: DemoState): WorkflowTemplate[] {
  const stored = presetTasksFollowTeamLeads(s, renameOldStandardTemplate(s.org.workflowTemplates ?? []))
  // Preset workflows read in, once loaded, until the club saves them, like the standard template.
  const templates = [...stored, ...(presetWorkflowSource?.(s) ?? []).filter(preset => !stored.some(template => template.id === preset.id))]
  if (templates.some(template => template.id === STANDARD_WORKFLOW_TEMPLATE_ID)) return copy(templates)
  const steps = withOwners(copy(orgSteps(s)), s.roles)
  const stepTeams = presetWorkflowStepTeams(s, steps)
  const standard: WorkflowTemplate = {
    id: STANDARD_WORKFLOW_TEMPLATE_ID,
    updatedOn: s.org.eventWorkflow?.updatedOn ?? s.today,
    versions: [{ version: 1, savedOn: s.org.eventWorkflow?.updatedOn ?? s.today, name: STANDARD_WORKFLOW_TEMPLATE_NAME, description: s.org.eventWorkflow?.summary ?? "Standard organization event workflow.", kind: "standard", steps, ...(steps.length && steps.every(step => !!stepTeams[step.key]) ? { teamMap: { version: 1, workflowId: STANDARD_WORKFLOW_TEMPLATE_ID, stepTeams } } : {}), ...(s.org.eventWorkflow?.branches ? { branches: copy(s.org.eventWorkflow.branches) } : {}) }],
  }
  return [...presetTasksFollowTeamLeads(s, [standard]), ...copy(templates)]
}

export function getWorkflowTemplate(s: DemoState, id: string): WorkflowTemplate | undefined {
  return getWorkflowTemplates(s).find(template => template.id === id)
}

export interface WorkflowDraftExpectation { version: number; digest: string | null }

/** Legacy route cleanup is deterministic, so its bookkeeping does not conflict with a draft edit. */
export function workflowDraftHead(template: WorkflowTemplate) {
  const cleaned = cleanTemplateRouteLinks(template)
  return { version: latestVersion(cleaned)?.version ?? 0, draft: cleaned.draft ?? null }
}

/** True when the template has a draft whose content differs from its last saved version: new events will not use those edits yet. */
export function hasUnsavedWorkflowChanges(template: WorkflowTemplate): boolean {
  if (!template.draft) return false
  const latest = latestVersion(template)
  return !latest || !sameJson(contentOf(latest), contentOf(template.draft))
}

export function publishedWorkflowTemplates(s: DemoState): { id: string; name: string; version: number }[] {
  return getWorkflowTemplates(s).flatMap(template => {
    const version = latestVersion(template)
    return version && !template.archivedOn ? [{ id: template.id, name: version.name, version: version.version }] : []
  })
}

export function findWorkflowTemplateVersion(s: DemoState, id: string, version?: number): WorkflowTemplateVersion | undefined {
  const template = getWorkflowTemplate(s, id)
  return version === undefined ? (template?.archivedOn || !template ? undefined : latestVersion(template)) : template?.versions.find(item => item.version === version)
}

/** Event creation uses active workflows. Historical views can still resolve archived versions. */
export function findActiveWorkflowTemplateVersion(s: DemoState, id: string, version?: number): WorkflowTemplateVersion | undefined {
  const template = getWorkflowTemplate(s, id)
  if (!template || template.archivedOn) return undefined
  return version === undefined ? latestVersion(template) : template.versions.find(item => item.version === version)
}

/** New UUID keys stay unchanged when task names, owners, time or canvas positions change. */
export const newWorkflowStepId = (): string => crypto.randomUUID()
export const newWorkflowTemplateId = (): string => crypto.randomUUID()

/** Structural checks shared by both editor views; empty drafts are allowed, empty published templates are not. */
export function workflowTemplateDraftError(draft: WorkflowTemplateContent, roles: Role[], publishing = false): string | null {
  if (!draft || !text(draft.name, 100, !publishing) || (draft.description !== undefined && !text(draft.description, 1000, true))) return "Give the workflow a name of up to 100 characters."
  if (!["standard", "custom"].includes(draft.kind) || !Array.isArray(draft.steps) || draft.steps.length > MAX_STEPS || (publishing && !draft.steps.length)) return `A saved workflow needs 1 to ${MAX_STEPS} tasks.`
  if (draft.teamExecution !== undefined && !["sequential", "dependencies"].includes(draft.teamExecution)) return "Choose a supported workflow execution mode."
  const customError = customConditionsError(draft.customConditions) ?? workflowQuestionSettingsError(draft)
  if (customError) return customError
  const customIds = new Set((draft.customConditions ?? []).map(item => item.id))
  const keys = new Set<string>()
  for (const step of draft.steps) {
    if (!step || !text(step.key, 40) || !/^[a-zA-Z0-9_-]+$/.test(step.key) || keys.has(step.key)) return "Every task needs a different stable ID."
    keys.add(step.key)
    if (!text(step.title, 120, !publishing) || !text(step.why, 400, true) || !text(step.source, 400, true) || !PHASE_LIST.includes(step.phase) || !["president", "vice_president", "finance", "programs", "marketing", "outreach", "secretary", "membership", "advisor"].includes(step.fn) || !Number.isInteger(step.estDays) || step.estDays < 0 || step.estDays > 30 || !["light", "medium", "heavy"].includes(step.tier)) return "Use a task name and 0 to 30 whole workdays."
    if (step.teamDefaultOwner !== undefined && (step.teamDefaultOwner !== true || !!step.ownerRoleId)) return "Choose either the team default or a fixed owner."
    if (step.ownerRoleId && !roles.some(role => role.id === step.ownerRoleId && role.fn !== "advisor")) return `Choose an existing owner role for “${step.title || "this task"}”.`
    if (step.cond !== undefined && !isWorkflowCondition(step.cond)) return "Choose an existing situation for each conditional task."
    if (step.customCond !== undefined && (typeof step.customCond !== "string" || !customIds.has(step.customCond))) return "Choose an existing custom condition for each conditional task."
    if (step.stepKind !== undefined && !["core", "situation"].includes(step.stepKind)) return "Choose a valid task type."
    if (step.startPolicy !== undefined && !["effort", "window"].includes(step.startPolicy)) return "Choose a valid task start policy."
    if (step.dependsOn !== undefined && (!Array.isArray(step.dependsOn) || step.dependsOn.some(id => typeof id !== "string"))) return "Select existing predecessor tasks."
    if (step.anchor && (step.anchor.kind !== "target" && step.anchor.kind !== "rule")) return "Template dates must be relative to the activity date."
    if (step.anchor && (!Number.isInteger(step.anchor.days) || Math.abs(step.anchor.days) > 365 || !["calendar", "business"].includes(step.anchor.unit))) return "Keep relative timing within one year."
    if (step.ruleIds !== undefined && (!Array.isArray(step.ruleIds) || step.ruleIds.some(id => !knownRuleIds.has(id)))) return "Use existing school rules."
    if (step.anchor?.kind === "rule" && !EVENT_STEPS.some(standard => sameJson(standard.anchor, step.anchor))) return "School deadlines come from the rule engine."
    if (step.timing && (!Number.isInteger(step.timing.startDays) || !Number.isInteger(step.timing.dueDays) || Math.abs(step.timing.startDays) > 365 || Math.abs(step.timing.dueDays) > 365 || step.timing.startDays < step.timing.dueDays || (step.timing.unit !== undefined && !["calendar", "business"].includes(step.timing.unit)))) return "The task window must start before its deadline."
  }
  const branchError = validateBranchDefinitions(draft.branches)
  if (branchError) return branchError
  const branchIds = new Set(["main", "legacy-before", "legacy-after", ...DEFAULT_WORKFLOW_BRANCHES.map(branch => branch.id), ...(draft.branches ?? []).map(branch => branch.id)])
  const definitions = resolveBranches(draft.steps, draft.branches)
  for (const branch of draft.branches ?? []) if (branch.defaultRoleId && !roles.some(role => role.id === branch.defaultRoleId)) return "Choose an existing default role for each branch."
  for (const step of draft.steps) {
    if (step.placement && (!branchIds.has(step.placement.branchId) || !Number.isFinite(step.placement.order))) return "Choose an existing workflow branch and position."
    const branch = branchOf(step, definitions)
    if (branch && (step.phase === "close") !== (branch.side === "after_event")) return "Keep a task and its branch on the same side of the activity date."
  }
  const milestoneError = draft.milestoneGraph === undefined ? null : workflowMilestoneGraphError(draft.milestoneGraph, draft.steps)
  if (milestoneError) return milestoneError
  const effectiveSteps = draft.milestoneGraph ? workflowMilestoneSteps(draft.steps, draft.milestoneGraph) : draft.steps
  const byId = new Map(effectiveSteps.map(step => [step.key, step]))
  const complete = new Set<string>(), active = new Set<string>()
  const visit = (key: string): boolean => {
    if (active.has(key)) return false
    if (complete.has(key)) return true
    active.add(key)
    for (const dependency of byId.get(key)?.dependsOn ?? []) if (!keys.has(dependency) || !visit(dependency)) return false
    active.delete(key)
    complete.add(key)
    return true
  }
  if (draft.steps.some(step => !visit(step.key))) return "Dependencies need existing tasks and must not form a loop."
  if (draft.teamMap && (draft.teamMap.version !== 1 || !text(draft.teamMap.workflowId, 100) || !draft.teamMap.stepTeams || typeof draft.teamMap.stepTeams !== "object" || Array.isArray(draft.teamMap.stepTeams) || Object.entries(draft.teamMap.stepTeams).some(([key, team]) => !keys.has(key) || !text(team, 100)))) return "Assign teams only to tasks in this workflow."
  if (draft.milestoneGraph?.teamBranches.some(branch => branch.stepIds.some(key => (draft.teamMap?.stepTeams[key] ?? "") !== branch.teamId))) return "Keep each branch task assigned to that branch's team."
  // The preset keeps ASU protections; its organization-standard core steps may be removed or moved (Restore Platypus preset brings them back).
  if (draft.kind === "standard") return checkWorkflow(draft.steps, roles, undefined, draft.branches, { requireCoreSteps: false }).find(issue => issue.level === "blocked")?.text ?? null
  // Custom templates are independent workflows. They do not inherit the standard event's 31 lifecycle tasks.
  return null
}

/** Protect school-required steps when editing any workflow definition or making it a saved version. */
export function retainedRuleError(before: WorkflowTemplateContent | undefined, after: WorkflowTemplateContent): string | null {
  const byKey = new Map(after.steps.map(step => [step.key, step]))
  const beforeBranches = before ? resolveBranches(before.steps, before.branches) : []
  const afterBranches = resolveBranches(after.steps, after.branches)
  const ancestors = (key: string, seen = new Set<string>()): Set<string> => {
    if (seen.has(key)) return seen
    seen.add(key)
    for (const parent of byKey.get(key)?.dependsOn ?? []) ancestors(parent, seen)
    return seen
  }
  for (const step of before?.steps.filter(isAsuStep) ?? []) {
    const next = after.steps.find(candidate => candidate.key === step.key)
    if (!next || !sameJson(next.anchor ?? null, step.anchor ?? null) || !sameJson(next.ruleIds ?? [], step.ruleIds ?? []) || next.cond !== step.cond || next.customCond !== step.customCond || scopeKey(next, afterBranches) !== scopeKey(step, beforeBranches)) return "Keep school-required tasks, their conditions and their official deadlines."
    if ((step.dependsOn ?? []).some(id => !ancestors(next.key).has(id))) return "Keep the predecessors required by a school task."
  }
  return null
}

function replaceTemplate(s: DemoState, template: WorkflowTemplate): DemoState {
  return { ...s, org: { ...s.org, workflowTemplates: getWorkflowTemplates(s).map(old => old.id === template.id ? copy(template) : old) } }
}

export function newWorkflowTemplate(s: DemoState, id: string, name = "Untitled workflow", seed?: WorkflowTemplateDraft): DemoState {
  if (!can(s, "workflow.edit") || !text(id, 100) || !text(name, 100) || getWorkflowTemplate(s, id) || getWorkflowTemplates(s).length >= MAX_WORKFLOW_TEMPLATES) return s
  const draft: WorkflowTemplateDraft = { name: name.trim(), kind: "custom", teamExecution: "dependencies", steps: [], baseVersion: 0, teamMap: { version: 1, workflowId: id, stepTeams: {} }, milestoneGraph: withDefaultDeadlineGroups(createWorkflowMilestoneGraph([], {}), false) }
  const template: WorkflowTemplate = { id, versions: [], draft, updatedOn: s.today }
  const created = { ...s, org: { ...s.org, workflowTemplates: [...getWorkflowTemplates(s), template] } }
  if (seed === undefined) return created
  if (!seed || seed.name !== draft.name || seed.teamMap?.workflowId !== id) return s
  const seeded = saveWorkflowTemplateDraft(created, id, seed)
  return seeded === created ? s : seeded
}

export function saveWorkflowTemplateDraft(s: DemoState, id: string, draft: WorkflowTemplateDraft): DemoState {
  if (!can(s, "workflow.edit")) return s
  if (workflowTemplateDraftError(draft, s.roles)) return s
  if (draft.teamExecution === "sequential") draft = { ...draft, steps: sequenceTeamStepsForDraft(s, draft.steps, draft.teamMap?.stepTeams ?? {}, draft.branches, draft.kind) }
  const template = getWorkflowTemplate(s, id)
  if (!template || template.archivedOn || draft.baseVersion !== (latestVersion(template)?.version ?? 0) || workflowTemplateDraftError(draft, s.roles) || draft.kind !== (template.draft?.kind ?? latestVersion(template)?.kind) || (draft.teamMap && draft.teamMap.workflowId !== id)) return s
  // Draft-only inserts must remain undoable; required ancestry comes from the
  // immutable saved definition, never from the immediately preceding edit.
  if (retainedRuleError(latestVersion(template), draft)) return s
  if (sameJson(template.draft, draft)) return s
  return replaceTemplate(s, { ...template, draft: copy(draft), updatedOn: s.today })
}

export function workflowTemplatePublishError(s: DemoState, id: string): string | null {
  if (!can(s, "workflow.edit")) return blockedReason(s, "workflow.edit")
  const template = getWorkflowTemplate(s, id)
  if (!template || template.archivedOn) return "This workflow is unavailable."
  const draft = template.draft
  if (!draft) return latestVersion(template) ? null : "Add a task before saving this workflow."
  if (draft.baseVersion !== (latestVersion(template)?.version ?? 0)) return "This workflow has a newer saved version. Reopen it before saving."
  const problem = workflowTemplateDraftError(draft, s.roles, true) ?? retainedRuleError(latestVersion(template), draft)
  if (problem) return problem
  if (draft.teamExecution === "sequential" && !sameJson(sequenceTeamSteps(draft.steps, draft.teamMap?.stepTeams ?? {}), draft.steps)) return "Save the sequential team draft before publishing."
  const teams = new Set((s.org.workflowTeams ?? []).map(team => team.id))
  if (draft.milestoneGraph) {
    const graphError = workflowMilestoneGraphError(draft.milestoneGraph, draft.steps, teams)
    if (graphError) return graphError
  }
  if (draft.steps.some(step => !teams.has(draft.teamMap?.stepTeams[step.key] ?? ""))) return "Choose an organization team for every task before saving."
  return null
}

export function publishWorkflowTemplate(s: DemoState, id: string, expectedDraft?: WorkflowTemplateDraft): DemoState {
  if (workflowTemplatePublishError(s, id)) return s
  const template = getWorkflowTemplate(s, id)!
  if (!template.draft || (expectedDraft !== undefined && !sameJson(template.draft, expectedDraft))) return s
  const content = contentOf(template.draft), latest = latestVersion(template)
  const { draft: _draft, ...rest } = template
  // A repeated Save is idempotent: do not manufacture a new version for unchanged definitions.
  const versions = latest && sameJson(contentOf(latest), content) ? template.versions : [...template.versions, { ...content, version: (latest?.version ?? 0) + 1, savedOn: s.today }]
  const saved = replaceTemplate(s, { ...rest, versions, updatedOn: s.today })
  if (id !== STANDARD_WORKFLOW_TEMPLATE_ID) return saved
  // The classic onboarding and older integrations still read the standard singleton.
  // Synchronize that definition only; custom templates never replace it or touch existing executions.
  return { ...saved, org: { ...saved.org, eventWorkflow: { ...saved.org.eventWorkflow, steps: copy(content.steps), ...(content.branches ? { branches: copy(content.branches) } : { branches: undefined }), updatedOn: s.today, summary: content.description ?? saved.org.eventWorkflow?.summary } } }
}

export function duplicateWorkflowTemplate(s: DemoState, sourceId: string, id: string, name: string, keyFactory: () => string = newWorkflowStepId): DemoState {
  if (!can(s, "workflow.edit") || !text(id, 100) || !text(name, 100) || getWorkflowTemplate(s, id) || getWorkflowTemplates(s).length >= MAX_WORKFLOW_TEMPLATES) return s
  const source = getWorkflowTemplate(s, sourceId)
  const original = source?.draft ?? (source ? latestVersion(source) : undefined)
  if (!source || source.archivedOn || !original) return s
  // Standard keys carry school/purchasing semantics. Their identity is (templateId,key); keep that meaning.
  const keys = new Map(original.steps.map(step => [step.key, original.kind === "standard" ? step.key : keyFactory()]))
  const steps = original.steps.map(step => ({ ...copy(step), key: keys.get(step.key)!, dependsOn: (step.dependsOn ?? []).map(key => keys.get(key)!).filter(Boolean) }))
  const stepTeams = Object.fromEntries(Object.entries(original.teamMap?.stepTeams ?? {}).flatMap(([key, team]) => keys.has(key) ? [[keys.get(key)!, team]] : []))
  const draft: WorkflowTemplateDraft = { ...contentOf(original), name: name.trim(), steps, baseVersion: 0, teamMap: { version: 1, workflowId: id, stepTeams } }
  if (draft.milestoneGraph) {
    const graph = draft.milestoneGraph, remap = (key: string) => keys.get(key) ?? key
    draft.milestoneGraph = { ...graph, spine: graph.spine.map(remap), teamBranches: graph.teamBranches.map(branch => ({ ...branch, fromId: remap(branch.fromId), toId: remap(branch.toId), stepIds: branch.stepIds.map(remap) })), taskAnchors: Object.fromEntries(Object.entries(graph.taskAnchors).map(([key, anchor]) => [remap(key), anchor])), ...(graph.taskDisplayOrder ? { taskDisplayOrder: graph.taskDisplayOrder.map(remap) } : {}) }
  }
  draft.milestoneGraph = withDefaultDeadlineGroups(draft.milestoneGraph ?? createDisplayMilestoneGraph(steps, stepTeams))
  if (workflowTemplateDraftError(draft, s.roles)) return s
  const template: WorkflowTemplate = { id, versions: [], draft, updatedOn: s.today, copiedFrom: { templateId: sourceId, templateVersion: latestVersion(source)?.version ?? 0 } }
  return { ...s, org: { ...s.org, workflowTemplates: [...getWorkflowTemplates(s), template] } }
}

/** Drop the unsaved draft so the editor shows the latest saved version again. Saved versions and activities are not touched. */
export function discardWorkflowTemplateDraft(s: DemoState, id: string): DemoState {
  if (!can(s, "workflow.edit")) return s
  const template = getWorkflowTemplate(s, id)
  if (!template?.draft || template.archivedOn || !latestVersion(template)) return s
  const { draft: _draft, ...rest } = template
  return replaceTemplate(s, { ...rest, updatedOn: s.today })
}

/** The original Platypus preset as a fresh organization gets it: the standard steps on their preset teams, each task on a team following its team lead. */
export function originalWorkflowPreset(s: DemoState, baseVersion: number): WorkflowTemplateDraft {
  const owned = withOwners(copy(EVENT_STEPS), s.roles)
  // Teams come from the owners, then every task on a team follows the team lead (Juanxi 2026-12-12). The team map keeps the teams.
  const stepTeams = presetWorkflowStepTeams(s, owned), steps = withTeamDefaultOwners(owned, stepTeams)
  return { name: STANDARD_WORKFLOW_TEMPLATE_NAME, description: "Standard organization event workflow.", kind: "standard", teamExecution: "dependencies", steps, baseVersion, teamMap: { version: 1, workflowId: STANDARD_WORKFLOW_TEMPLATE_ID, stepTeams }, milestoneGraph: withDefaultDeadlineGroups(createDisplayMilestoneGraph(steps, stepTeams)) }
}

/** Replace the preset's draft with the original Platypus preset. It becomes a new version only when saved; saved versions and activities are not touched. */
export function restoreWorkflowPreset(s: DemoState, id: string): DemoState {
  if (!can(s, "workflow.edit") || id !== STANDARD_WORKFLOW_TEMPLATE_ID) return s
  const template = getWorkflowTemplate(s, id)
  if (!template) return s
  const draft = originalWorkflowPreset(s, latestVersion(template)?.version ?? 0)
  if (workflowTemplateDraftError(draft, s.roles) || retainedRuleError(latestVersion(template), draft)) return s
  if (sameJson(template.draft, draft)) return s
  return replaceTemplate(s, { ...template, draft, updatedOn: s.today })
}

export function setDefaultWorkflowTemplate(s: DemoState, id: string): DemoState {
  if (!can(s, "workflow.edit") || !findWorkflowTemplateVersion(s, id) || s.org.defaultWorkflowTemplateId === id) return s
  return { ...s, org: { ...s.org, defaultWorkflowTemplateId: id } }
}

/** Archive and switch a deleted default in one validated update. Published versions remain addressable by ID/version. */
export function archiveWorkflowTemplate(s: DemoState, id: string, replacementId?: string): DemoState {
  if (!can(s, "workflow.edit") || id === STANDARD_WORKFLOW_TEMPLATE_ID) return s
  const template = getWorkflowTemplate(s, id)
  if (!template || template.archivedOn) return s
  const replacesDefault = s.org.defaultWorkflowTemplateId === id
  if (replacesDefault && (!replacementId || replacementId === id || !findWorkflowTemplateVersion(s, replacementId))) return s
  const archived = replaceTemplate(s, { ...template, archivedOn: s.today, updatedOn: s.today })
  return replacesDefault ? { ...archived, org: { ...archived.org, defaultWorkflowTemplateId: replacementId } } : archived
}

export function restoreArchivedWorkflowTemplate(s: DemoState, id: string): DemoState {
  if (!can(s, "workflow.edit")) return s
  const template = getWorkflowTemplate(s, id)
  if (!template?.archivedOn) return s
  const { archivedOn: _archivedOn, ...rest } = template
  return replaceTemplate(s, { ...rest, updatedOn: s.today })
}

/** Recover a saved version to the draft. A separate Save version publishes it. */
export function restoreWorkflowTemplateVersion(s: DemoState, id: string, version: number): DemoState {
  const template = getWorkflowTemplate(s, id)
  const source = template?.versions.find(item => item.version === version)
  if (!template || !source || template.archivedOn) return s
  return saveWorkflowTemplateDraft(s, id, { ...contentOf(source), baseVersion: latestVersion(template)!.version })
}

/**
 * `eventDays`: how long this event lasts, asked when it is created (DECISIONS §11.14). It sets the event days of the event's own copy,
 * the same field "Event lasts" edits later. Absent (older drafts and every other path): the version's own "Usually lasts".
 */
export interface WorkflowTemplateSelection { templateId: string; templateVersion?: number; runId?: string; eventDays?: EventDayCount }

/** How many days a version's events usually last ("Usually lasts"): its event days; one for a version without a milestone graph. */
export function usualEventDays(version: Pick<WorkflowTemplateContent, "milestoneGraph">): EventDayCount {
  const count = version.milestoneGraph?.eventDays.length
  return isEventDayCount(count) ? count : 1
}
export interface WorkflowInstantiation { event: Event; nodes: Node[]; error?: string }

/**
 * The team of each task of a workflow version or draft, as an event made from it would get them: its explicit team, else (the
 * standard workflow) its preset team, else its owner role's team. Teams that no longer exist are left out.
 */
export function effectiveStepTeams(s: DemoState, version: Pick<WorkflowTemplateContent, "kind" | "steps" | "teamMap">): Record<string, string> {
  const teamIds = new Set((s.org.workflowTeams ?? []).map(team => team.id))
  const stepTeams = version.kind === "standard" ? presetWorkflowStepTeams(s, version.steps, version.teamMap?.stepTeams) : { ...version.teamMap?.stepTeams }
  // Only explicit organization metadata supplies grouping. No role-name/function guessing.
  for (const step of version.steps) if (!stepTeams[step.key] && step.ownerRoleId) {
    const team = s.org.workflowRoleTeams?.[step.ownerRoleId]
    if (team && teamIds.has(team)) stepTeams[step.key] = team
  }
  return stepTeams
}

function executionTeamSnapshot(s: DemoState, version: WorkflowTemplateVersion) {
  const teams = copy(s.org.workflowTeams ?? [])
  const teamIds = new Set(teams.map(team => team.id))
  return { teams, teamIds, stepTeams: effectiveStepTeams(s, version) }
}

/** Offer only lengths that the chosen version can instantiate, preserving its valid existing length. */
export function eventLengthChoices(s: DemoState, version: WorkflowTemplateVersion): EventDayCount[] {
  const { teamIds, stepTeams } = executionTeamSnapshot(s, version)
  const graph = version.milestoneGraph ?? createDisplayMilestoneGraph(version.steps, stepTeams)
  return EVENT_DAY_COUNTS.filter(count => {
    if (count === usualEventDays(version)) return true
    const resized = withEventDayCount(version.steps, graph, count)
    return resized.eventDays.length === count && !workflowMilestoneGraphError(resized, version.steps, teamIds)
  })
}

/** Approval and execution share the same fresh-state checks, including teams changed since publication. */
export function workflowTemplateRunError(s: DemoState, version: WorkflowTemplateVersion): string | null {
  const problem = workflowTemplateDraftError(version, s.roles, true)
  if (problem) return problem
  const { teamIds, stepTeams } = executionTeamSnapshot(s, version)
  if (version.milestoneGraph) {
    const graphError = workflowMilestoneGraphError(version.milestoneGraph, version.steps, teamIds)
    if (graphError) return graphError
  }
  if ((version.kind === "custom" || version.teamMap) && version.steps.some(step => !teamIds.has(stepTeams[step.key]))) return "An organization team used by this workflow is missing. Update and save the workflow before creating an activity."
  return null
}

/** A single batch projection. No date arithmetic, no AI, and never another execution's progress or work. */
export function instantiateWorkflowTemplate(s: DemoState, event: Event, selection: WorkflowTemplateSelection): WorkflowInstantiation {
  const fail = (error: string): WorkflowInstantiation => ({ event, nodes: [], error })
  const existing = s.events.find(candidate => candidate.id === event.id)
  const runId = selection.runId ?? event.id
  if (!text(runId, 180)) return fail("Choose a valid workflow execution ID.")
  if (existing) {
    const run = existing.workflowRun
    if (run?.id === runId && run.templateId === selection.templateId && (selection.templateVersion === undefined || run.templateVersion === selection.templateVersion)) return { event: existing, nodes: [] }
    return fail("This activity already exists. Its tasks were not replaced.")
  }
  if (s.events.some(candidate => candidate.workflowRun?.id === runId)) return fail("This workflow execution already belongs to another activity.")
  const version = findActiveWorkflowTemplateVersion(s, selection.templateId, selection.templateVersion)
  if (!version) return fail("That saved workflow version is no longer available. Choose a saved workflow.")
  const problem = workflowTemplateRunError(s, version)
  if (problem) return fail(problem)
  const { teams, teamIds, stepTeams } = executionTeamSnapshot(s, version)
  const snapshot = { ...copy(version), teams, teamMap: { version: 1 as const, workflowId: selection.templateId, stepTeams } }
  snapshot.steps = withTeamDefaultForUnsetOwners(snapshot.steps, Object.fromEntries(Object.entries(stepTeams).filter(([, teamId]) => teamIds.has(teamId))))
  // The event length chosen at creation (DECISIONS §11.14), stored as the event days of the copy, exactly as its "Event lasts" stores
  // them later: a version without a milestone graph gets the graph Edit flow shows for it (runMilestoneGraph), only when it needs multiple days; one day on such a version leaves the copy as it always was.
  if (selection.eventDays !== undefined) {
    if (!isEventDayCount(selection.eventDays)) return fail("An event lasts one to three days.")
    const graph = snapshot.milestoneGraph ?? (selection.eventDays > 1 ? createDisplayMilestoneGraph(snapshot.steps, stepTeams) : undefined)
    if (graph) {
      snapshot.milestoneGraph = withEventDayCount(snapshot.steps, graph, selection.eventDays)
      if (snapshot.milestoneGraph.eventDays.length !== selection.eventDays || workflowMilestoneGraphError(snapshot.milestoneGraph, snapshot.steps, teamIds)) return fail("This workflow cannot be set to that event length.")
    }
  }
  // Only this version's own conditions are kept on the event; any other answer could never apply to its tasks.
  const customIds = new Set((version.customConditions ?? []).map(item => item.id))
  const customChecks = Object.fromEntries(Object.entries(event.customChecks ?? {}).filter(([id, on]) => on === true && customIds.has(id)))
  const { customChecks: _answers, ...facts } = event
  void _answers
  const withRun: Event = { ...facts, ...(Object.keys(customChecks).length ? { customChecks } : {}), ...(snapshot.branches ? { workflowBranches: copy(snapshot.branches) } : {}), workflowRun: { id: runId, templateId: selection.templateId, templateVersion: version.version, templateName: version.name, snapshot } }
  const definition = snapshot.milestoneGraph ? workflowMilestoneSteps(snapshot.steps, snapshot.milestoneGraph) : snapshot.steps
  const steps = resolveTeamTaskOwners(s, definition, stepTeams, withRun.teamLeads)
  const generated = buildEventNodes(withRun, s.roles, { steps, branches: snapshot.branches, mode: snapshot.kind, explicitOwnersOnly: true, restoreMissingCore: false })
  const ids = new Map(generated.map(node => [node.id, `${runId}:${node.stepKey}`]))
  const nodes = generated.map(node => ({ ...node, id: ids.get(node.id)!, dependsOn: node.dependsOn.map(id => ids.get(id)!).filter(Boolean), workflowSource: { runId, templateId: selection.templateId, templateVersion: version.version, templateStepId: node.stepKey! }, ...(stepTeams[node.stepKey!] && teamIds.has(stepTeams[node.stepKey!]) ? { teamId: stepTeams[node.stepKey!] } : {}), assignedOn: s.today, ownerVersion: 0, status: node.ownerId ? "accepted" as const : "unclaimed" as const, acceptedOn: node.ownerId ? s.today : null }))
  if (nodes.some(node => s.nodes.some(old => old.id === node.id))) return fail("A task with this execution ID already exists. No tasks were added.")
  return { event: withRun, nodes }
}
