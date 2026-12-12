import type { StepCond, StepTemplate, WorkflowBranch } from "../../data/types"
import { CUSTOM_QUESTION_PREFIX, conditionQuestionIds, questionSettingsOf, tidyQuestionLabel, workflowQuestionCatalog } from "../../engine/eventQuestions"
import { branchConditions, branchOf, conditionsOf, placementOf, resolveBranches } from "../../engine/workflowBranches"
import { coreCondition, isAsuStep, isCoreStep } from "../../engine/workflowPolicy"
import type { BuilderPolicy, BuilderSnapshot } from "./model"

export function taskConditionSituations({ steps, branches }: BuilderSnapshot, policy: BuilderPolicy): WorkflowBranch[] {
  return resolveBranches(steps, branches).filter(branch => branchConditions(branch).length > 0
    && (policy === "standard" || branches?.some(item => item.id === branch.id) || steps.some(step => placementOf(step).branchId === branch.id)))
}

export const hasFixedCondition = (step: StepTemplate, policy: BuilderPolicy) =>
  isAsuStep(step) || (policy === "standard" && isCoreStep(step))

/** Choosing another rule deliberately replaces the previous combination. */
export function changeTaskCondition(step: StepTemplate, choice: string, situations: WorkflowBranch[]): StepTemplate {
  const { cond: _condition, customCond: _custom, ...rest } = step
  void _condition; void _custom
  const { branchId: oldBranch, order } = placementOf(step)
  const branchId = choice.startsWith("branch:") ? choice.slice(7) : situations.some(branch => branch.id === oldBranch) ? "main" : oldBranch
  const branch = situations.find(item => item.id === branchId)
  return { ...rest, placement: { branchId, order }, stepKind: choice ? "situation" : "core",
    ...(branch ? { phase: branch.side === "after_event" ? "close" : "prepare" } : {}),
    ...(choice.startsWith("condition:") ? { cond: choice.slice(10) as StepCond } : {}),
    ...(choice.startsWith("custom:") ? { customCond: choice.slice(7) } : {}) }
}

/** The tasks whose "When this task applies" depends on one Manage conditions question (`food`, `custom:cc-1`, …). */
export function questionTasks(snapshot: BuilderSnapshot, policy: BuilderPolicy, questionId: string): StepTemplate[] {
  if (questionId.startsWith(CUSTOM_QUESTION_PREFIX)) {
    const id = questionId.slice(CUSTOM_QUESTION_PREFIX.length)
    return snapshot.steps.filter(step => step.customCond === id)
  }
  const definitions = resolveBranches(snapshot.steps, snapshot.branches)
  return snapshot.steps.filter(step => {
    // A standard core task ignores its own condition (the event form does not ask for it); only its purchasing-chain rule counts.
    const conditions = policy === "standard" && isCoreStep(step) ? [coreCondition(step)].filter((value): value is StepCond => !!value) : conditionsOf(step, definitions)
    return conditions.some(condition => conditionQuestionIds(condition).includes(questionId))
  })
}

/** Tasks that keep their condition because the school or the standard workflow requires them: their question cannot be deleted. */
export const fixedQuestionTasks = (snapshot: BuilderSnapshot, policy: BuilderPolicy, questionId: string) =>
  questionTasks(snapshot, policy, questionId).filter(step => hasFixedCondition(step, policy))

/**
 * Deletes a question from this workflow and moves the tasks that used it to `replacement`: "always" (no condition),
 * "condition:<cond>" or "custom:<id>". A custom question is removed from the template; a built-in one stays hidden in this
 * workflow's question settings, so events created earlier and other workflows are unchanged. Returns the snapshot unchanged when a
 * school-required or standard core task depends on the question.
 *
 * A task's conditions that do not ask this question stay, including one its lane asked when the task leaves that lane. A task has
 * one built-in and one custom condition at most, so when the kept condition already fills the place the replacement needs, the task
 * keeps its own condition (see keptConditionTasks).
 */
export function deleteQuestion(snapshot: BuilderSnapshot, policy: BuilderPolicy, questionId: string, replacement: string): BuilderSnapshot {
  if (fixedQuestionTasks(snapshot, policy, questionId).length) return snapshot
  const custom = questionId.startsWith(CUSTOM_QUESTION_PREFIX) ? questionId.slice(CUSTOM_QUESTION_PREFIX.length) : null
  if (custom && !(snapshot.customConditions ?? []).some(item => item.id === custom)) return snapshot
  if (!custom && !workflowQuestionCatalog(snapshot).some(question => question.id === questionId)) return snapshot
  const users = new Set(questionTasks(snapshot, policy, questionId))
  const definitions = resolveBranches(snapshot.steps, snapshot.branches)
  const situations = new Set(taskConditionSituations(snapshot, policy).map(branch => branch.id))
  const uses = (condition: StepCond) => conditionQuestionIds(condition).includes(questionId)
  const steps = snapshot.steps.map(step => {
    if (!users.has(step)) return step
    const { cond, customCond, ...rest } = step
    const placement = placementOf(step)
    const laneConditions = branchConditions(branchOf(step, definitions))
    // A situation lane that asks this question no longer fits the task, so it joins the main flow, as choosing "Always" does.
    const leaveLane = !custom && laneConditions.some(uses)
    const next: StepTemplate = { ...rest, ...(leaveLane ? { placement: { branchId: "main", order: placement.order } } : {}) }
    const keptCond = cond !== undefined && (custom || !uses(cond)) ? cond : leaveLane ? laneConditions.find(condition => !uses(condition)) : undefined
    if (keptCond !== undefined) next.cond = keptCond
    if (customCond !== undefined && customCond !== custom) next.customCond = customCond
    if (replacement.startsWith("condition:") && next.cond === undefined) next.cond = replacement.slice(10) as StepCond
    if (replacement.startsWith("custom:") && next.customCond === undefined) next.customCond = replacement.slice(7)
    const lane = leaveLane ? "main" : placement.branchId
    next.stepKind = next.cond !== undefined || next.customCond !== undefined || situations.has(lane) ? "situation" : "core"
    return next
  })
  const settings = questionSettingsOf(snapshot)
  return { ...snapshot, steps,
    ...(custom ? { customConditions: (snapshot.customConditions ?? []).filter(item => item.id !== custom) } : {}),
    eventQuestionSettings: custom ? settings.filter(row => row.id !== questionId)
      : settings.map(row => row.id === questionId ? { ...row, removed: true as const } : row) }
}

/**
 * The tasks that keep another condition of their own when the question is deleted, instead of moving to `replacement` (or, for
 * "always", instead of applying to every event).
 */
export function keptConditionTasks(snapshot: BuilderSnapshot, policy: BuilderPolicy, questionId: string, replacement: string): StepTemplate[] {
  const after = new Map(deleteQuestion(snapshot, policy, questionId, replacement).steps.map(step => [step.key, step]))
  return questionTasks(snapshot, policy, questionId).filter(step => {
    const next = after.get(step.key)
    if (!next) return false
    if (replacement.startsWith("condition:")) return next.cond !== replacement.slice(10)
    if (replacement.startsWith("custom:")) return next.customCond !== replacement.slice(7)
    return next.stepKind === "situation"
  })
}

/** Brings back a deleted built-in question whose label matches, so "Add question" with its name restores it. */
export function restoreQuestion(snapshot: BuilderSnapshot, label: string): BuilderSnapshot | null {
  const name = tidyQuestionLabel(label).toLowerCase()
  const question = workflowQuestionCatalog(snapshot).find(item => item.removed && tidyQuestionLabel(item.label).toLowerCase() === name)
  if (!question) return null
  return { ...snapshot, eventQuestionSettings: questionSettingsOf(snapshot).map(row => row.id === question.id ? { id: row.id, common: row.common } : row) }
}
