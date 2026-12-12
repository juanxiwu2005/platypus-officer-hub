import type { StepTemplate, WorkflowBranch, WorkflowMilestoneGraph, WorkflowQuestionSetting } from "../../data/types"
import { checkWorkflow, MAX_STEPS } from "../../engine/workflow"
import { deletionReason, isAsuStep, isCoreStep } from "../../engine/workflowPolicy"
import { placementOf } from "../../engine/workflowBranches"
import { workflowStepKind } from "../../engine/workflowStepKind"
import type { Role } from "../../data/types"

/** A run may carry its saved questions but only a template draft edits them. */
export interface BuilderSnapshot { steps: StepTemplate[]; branches?: WorkflowBranch[]; stepTeams: Record<string, string>; milestoneGraph?: WorkflowMilestoneGraph; customConditions?: CustomCondition[]; eventQuestionSettings?: WorkflowQuestionSetting[] }
export interface CustomCondition { id: string; label: string }
/** A team as the editor sees it; `leadRoleId` names the role that owns its new tasks by default (DECISIONS §6a). */
export interface BuilderTeam { id: string; name: string; leadRoleId?: string }
export type BuilderPolicy = "standard" | "custom"

/** UUIDs are authored identities: a title, row position or team change never regenerates them. */
export const newBuilderStepId = (): string => crypto.randomUUID()

export function graphError(steps: StepTemplate[]): string | null {
  if (steps.length > MAX_STEPS) return `A workflow can have up to ${MAX_STEPS} tasks.`
  const keys = new Set(steps.map(step => step.key))
  if (keys.size !== steps.length) return "Task identifiers must be unique."
  const visited = new Set<string>(), visiting = new Set<string>()
  const by = new Map(steps.map(step => [step.key, step]))
  const cycle = (id: string): boolean => {
    if (visiting.has(id)) return true
    if (visited.has(id)) return false
    visiting.add(id)
    if ((by.get(id)?.dependsOn ?? []).some(cycle)) return true
    visiting.delete(id); visited.add(id)
    return false
  }
  for (const step of steps) {
    if ((step.dependsOn ?? []).some(id => !keys.has(id))) return "A prerequisite no longer exists in this workflow."
    if (cycle(step.key)) return "This dependency would create a loop."
  }
  return null
}

export function editError(previous: BuilderSnapshot, next: BuilderSnapshot, policy: BuilderPolicy, roles: Role[]): string | null {
  const generic = graphError(next.steps)
  if (generic) return generic
  if (policy === "custom") return null
  // An unfinished draft can be repaired one edit at a time, but may not acquire a new policy violation.
  // Template authoring: the organization's own core steps may be removed or moved; ASU steps stay protected.
  const options = { requireCoreSteps: false }
  const old = new Set(checkWorkflow(previous.steps, roles, undefined, previous.branches, options).filter(issue => issue.level === "blocked").map(issue => `${issue.key}:${issue.text}`))
  return checkWorkflow(next.steps, roles, undefined, next.branches, options).find(issue => issue.level === "blocked" && !old.has(`${issue.key}:${issue.text}`))?.text ?? null
}

export function createBuilderStep(title: string, reference?: StepTemplate, branches?: WorkflowBranch[], key = newBuilderStepId()): StepTemplate {
  return {
    key, title, fn: reference?.fn ?? "programs", ownerRoleId: reference?.ownerRoleId ?? null,
    phase: reference?.phase ?? "prepare", placement: reference ? { ...placementOf(reference), order: placementOf(reference).order + 0.5 } : { branchId: "main", order: 0 },
    stepKind: reference ? workflowStepKind(reference, branches) : "core", ...(reference?.cond ? { cond: reference.cond } : {}),
    estDays: 1, startPolicy: "effort", tier: "light", dependsOn: [],
    anchor: reference?.anchor?.kind === "target" ? { ...reference.anchor } : { kind: "target", days: 7, unit: "calendar", label: "Workflow target" },
    why: "", source: "Created in Settings → Workflow", custom: true,
  }
}

/**
 * ASU-rule steps, and steps an ASU step waits for, always stay. In the preset the organization's own core
 * steps may be removed (Restore Platypus preset brings them back); custom templates protect only ASU steps.
 */
export function builderDeletionReason(step: StepTemplate, policy: BuilderPolicy, steps: readonly StepTemplate[] = []): string | null {
  if (isAsuStep(step)) return deletionReason(step)
  if (steps.some(other => other.key !== step.key && isAsuStep(other) && other.dependsOn?.includes(step.key))) return "A school-required step waits for this step."
  if (policy !== "standard" || isCoreStep(step)) return null
  return deletionReason(step)
}

export function deleteBuilderStep(snapshot: BuilderSnapshot, key: string): BuilderSnapshot {
  const gone = snapshot.steps.find(step => step.key === key)
  if (!gone) return snapshot
  const { [key]: _removed, ...stepTeams } = snapshot.stepTeams
  return { ...snapshot, stepTeams, steps: snapshot.steps.filter(step => step.key !== key).map(step => step.dependsOn?.includes(key) ? { ...step, dependsOn: [...new Set([...step.dependsOn.filter(id => id !== key), ...(gone.dependsOn ?? [])])] } : step) }
}

/** Settings insertion always follows the clicked task's team, regardless of incoming business branches. */
export function insertTeamBuilderStep(snapshot: BuilderSnapshot, referenceId: string, position: "before" | "after", key = newBuilderStepId()): BuilderSnapshot {
  const reference = snapshot.steps.find(step => step.key === referenceId)
  if (!reference) return snapshot
  const team = snapshot.stepTeams[referenceId]
  const fresh = createBuilderStep("New task", reference, snapshot.branches, key)
  fresh.dependsOn = position === "after" ? [referenceId] : [...(reference.dependsOn ?? [])]
  const steps = snapshot.steps.map(step => {
    if (position === "before" && step.key === referenceId) return { ...step, dependsOn: [...(step.dependsOn ?? []).filter(id => !team || snapshot.stepTeams[id] !== team), fresh.key] }
    if (position === "after" && team && snapshot.stepTeams[step.key] === team && step.dependsOn?.includes(referenceId)) return { ...step, dependsOn: step.dependsOn.map(id => id === referenceId ? fresh.key : id) }
    return step
  })
  return { ...snapshot, steps: [...steps, fresh], stepTeams: { ...snapshot.stepTeams, ...(team ? { [fresh.key]: team } : {}) } }
}
