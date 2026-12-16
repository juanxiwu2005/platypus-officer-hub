import type { StepCond, StepTemplate, WorkflowBranch } from "../../data/types"
import { branchConditions, conditionsOf, placementOf, resolveBranches } from "../../engine/workflowBranches"
import { coreCondition, isAsuStep, isCoreStep } from "../../engine/workflowPolicy"
import type { BuilderPolicy, BuilderSnapshot } from "./model"
import { conditionUsesQuestion, CUSTOM_QUESTION_PREFIX, questionSettingsOf } from "../../engine/eventQuestions"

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

export function deleteBuilderCondition(snapshot: BuilderSnapshot, policy: BuilderPolicy, id: string, replacement: string): BuilderSnapshot {
  const situations = taskConditionSituations(snapshot, policy)
  return { ...snapshot, customConditions: snapshot.customConditions?.filter(question => question.id !== id),
    eventQuestionSettings: snapshot.eventQuestionSettings?.filter(row => row.id !== `custom:${id}`),
    steps: snapshot.steps.map(step => {
      if (step.customCond !== id) return step
      // Another custom question takes this question's place without dropping independent legacy conditions.
      return replacement.startsWith("custom:") ? { ...step, customCond: replacement.slice(7) }
        : changeTaskCondition(step, replacement === "always" ? "" : replacement, situations)
    }) }
}

/** Which tasks currently cause the new event form to ask a particular question. */
export function tasksUsingQuestion(snapshot: BuilderSnapshot, policy: BuilderPolicy, questionId: string): StepTemplate[] {
  if (questionId.startsWith(CUSTOM_QUESTION_PREFIX)) return snapshot.steps.filter(step => step.customCond === questionId.slice(CUSTOM_QUESTION_PREFIX.length))
  const branches = resolveBranches(snapshot.steps, snapshot.branches)
  return snapshot.steps.filter(step => {
    if (policy === "standard" && isCoreStep(step)) {
      const condition = coreCondition(step)
      return !!condition && conditionUsesQuestion(condition, questionId)
    }
    return conditionsOf(step, branches).some(condition => conditionUsesQuestion(condition, questionId))
  })
}

export function removeBuilderQuestion(snapshot: BuilderSnapshot, policy: BuilderPolicy, questionId: string, replacement: string): BuilderSnapshot {
  const affected = tasksUsingQuestion(snapshot, policy, questionId)
  if (affected.some(step => hasFixedCondition(step, policy))) return snapshot
  if (questionId.startsWith(CUSTOM_QUESTION_PREFIX)) return deleteBuilderCondition(snapshot, policy, questionId.slice(CUSTOM_QUESTION_PREFIX.length), replacement)
  const affectedKeys = new Set(affected.map(step => step.key))
  const situations = taskConditionSituations(snapshot, policy)
  return { ...snapshot,
    eventQuestionSettings: questionSettingsOf(snapshot).map(setting => setting.id === questionId ? { ...setting, removed: true } : setting),
    steps: snapshot.steps.map(step => affectedKeys.has(step.key) ? changeTaskCondition(step, replacement === "always" ? "" : replacement, situations) : step),
  }
}
