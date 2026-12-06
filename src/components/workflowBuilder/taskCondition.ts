import type { StepCond, StepTemplate, WorkflowBranch } from "../../data/types"
import { branchConditions, placementOf, resolveBranches } from "../../engine/workflowBranches"
import { isAsuStep, isCoreStep } from "../../engine/workflowPolicy"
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
