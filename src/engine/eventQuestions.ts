import type { Event, EventCheck, EventChecks, StepCond, StepTemplate, WorkflowBranch, WorkflowQuestionSetting, WorkflowTemplateContent } from "../data/types"
import { EVENT_CHECKLIST } from "../data/eventChecklist"
import { CONDITIONS, branchMatchesEvent, customCondMet, stepsFor } from "./playbooks"
import { WORKFLOW_CONDITION_LABELS, branchOf, conditionsOf, isWorkflowCondition, resolveBranches } from "./workflowBranches"
import { coreCondition, isAsuStep, isCoreStep } from "./workflowPolicy"
import { workflowMilestoneSteps } from "./workflowMilestones"

/*
 * New event questions (owner decision, Dec 3 2026). The New event form asks only the questions the chosen template version
 * needs: one question per underlying event fact, however many tasks or branches use it. ASU compliance questions stay in
 * their own, always-present "ASU requirements" section and are never repeated in the workflow section. A template may also
 * define its own yes/no conditions ("Livestreamed"); those are versioned with the template and answered in `customChecks`.
 * Everything here is pure: no dates, no AI, no state.
 */

export type QuestionSection = "workflow" | "school"
export interface QuestionOption { value: string; label: string }
export interface Question {
  /** A fact id ("venue", "food", "funding", "speaker", an event check) or `custom:<condition id>`. */
  id: string
  label: string
  kind: "boolean" | "select"
  options?: QuestionOption[]
  section: QuestionSection
  common?: boolean
  /** A built-in question deleted from this workflow (Manage conditions). */
  removed?: boolean
}

/** The answers the form edits. Matches the create_event fields plus the template's own conditions. */
export interface IntakeAnswers {
  headcount: number
  venue: Event["venue"]
  food: Event["food"]
  funding: Event["funding"]
  speaker: boolean
  checks: EventChecks
  customChecks: Record<string, boolean>
}

export const MAX_CUSTOM_CONDITIONS = 12
export const MAX_CUSTOM_CONDITION_LABEL = 60
export const CUSTOM_QUESTION_PREFIX = "custom:"
const customIdPattern = /^[a-z][a-z0-9-]{0,39}$/

/** The ASU questions, always asked in this order. Venue covers R01/R03/R04/R14; the others gate school-rule tasks. Advisor and prize moved here (Juanxi, 2026-12-04). */
const SCHOOL_IDS = ["venue", "advisor", "prize", "safety", "alcohol", "drone", "schoolApproval"] as const
const SCHOOL = new Set<string>(SCHOOL_IDS)
/** Facts a condition is derived from. Headcount is always asked by the form, so it is not listed. */
const FACTS: Record<StepCond, readonly string[]> = {
  campus: ["venue"], offcampus: ["venue"], speaker: ["speaker"], externalGuest: ["speaker", "partner"],
  usgFood: ["food", "funding"], usgSpeaker: ["speaker", "funding"], offsite: ["food"], dining: ["food"], onsite: ["food"], tbd: ["food"], food: ["food"],
  funding: ["funding"], externalFood: ["food"], onsiteFood: ["food"], partner: ["partner"], travel: ["travel"], parking: ["parking"], advisor: ["advisor"],
  access: ["access"], safety: ["safety"], outdoor: ["outdoor"], alcohol: ["alcohol"], drone: ["drone"], media: ["media"], prize: ["prize"],
  schoolApproval: ["schoolApproval"], content: ["content"], rsvp: ["rsvp"], large: ["travel", "outdoor", "safety", "alcohol", "drone"],
}
/** Conditions that need to know who provides the food, not only whether there is food. */
const PROVIDER_CONDITIONS = new Set<StepCond>(["offsite", "dining", "onsite", "tbd", "externalFood", "onsiteFood"])
/** Conditions that need the funding source, not only whether funding is needed. */
const SOURCE_CONDITIONS = new Set<StepCond>(["usgFood", "usgSpeaker"])
const WORKFLOW_ORDER = [...new Set(["food", "funding", "speaker", "partner", ...EVENT_CHECKLIST.map(item => item.key), "content"])].filter(id => !SCHOOL.has(id) && Object.values(FACTS).some(facts => facts.includes(id)))
const LABELS: Record<string, string> = { ...Object.fromEntries(EVENT_CHECKLIST.map(item => [item.key, item.label])), speaker: "Guest speaker or performer", content: "Content to produce or share", safety: "Security, EMS, VIP, or elevated safety risk" }
const FOOD_YES_NO: QuestionOption[] = [{ value: "no", label: "No" }, { value: "yes", label: "Yes" }]
const FOOD_PROVIDERS: QuestionOption[] = [{ value: "no", label: "No" }, { value: "yes", label: "Yes, provider not decided" }, { value: "dining", label: "Sun Devil Dining" }, { value: "offsite", label: "Outside caterer" }, { value: "onsite", label: "Made on site" }]
const FUNDING_SOURCES: QuestionOption[] = [{ value: "none", label: "None" }, { value: "usg", label: "USG" }, { value: "college", label: "College" }, { value: "dues", label: "Club dues" }, { value: "sponsor", label: "Sponsor" }]
const VENUES: QuestionOption[] = [{ value: "campus", label: "On campus" }, { value: "offcampus", label: "Off campus" }]
const FOODS: Event["food"][] = ["none", "dining", "offsite", "onsite", "tbd"]
const FUNDINGS: Event["funding"][] = ["none", "usg", "college", "dues", "sponsor"]

/** The steps an event is generated from, with the version's authored paths applied (what instantiateWorkflowTemplate uses). */
export function generationSteps(version: Pick<WorkflowTemplateContent, "steps" | "milestoneGraph">): StepTemplate[] {
  return version.milestoneGraph ? workflowMilestoneSteps(version.steps, version.milestoneGraph) : version.steps
}

/**
 * The conditions this version actually uses. A core task of a standard template takes no condition of its own, so its conditions do
 * not count; the standard purchasing chain's funding condition (workflowPolicy.ts coreCondition) does.
 */
export function usedConditions(version: Pick<WorkflowTemplateContent, "kind" | "steps" | "branches" | "customConditions">): { standard: StepCond[]; custom: string[] } {
  const definitions = resolveBranches(version.steps, version.branches)
  const standard = new Set<StepCond>(), custom = new Set<string>()
  const known = new Set((version.customConditions ?? []).map(item => item.id))
  for (const step of version.steps) {
    if (version.kind === "standard" && isCoreStep(step)) { const cond = coreCondition(step); if (cond) standard.add(cond); continue }
    for (const condition of conditionsOf(step, definitions)) if (isWorkflowCondition(condition)) standard.add(condition)
    if (step.customCond !== undefined && known.has(step.customCond)) custom.add(step.customCond)
  }
  return { standard: [...standard], custom: (version.customConditions ?? []).map(item => item.id).filter(id => custom.has(id)) }
}

const schoolQuestion = (id: (typeof SCHOOL_IDS)[number]): Question => id === "venue"
  ? { id, label: "Venue", kind: "select", options: VENUES, section: "school" }
  : { id, label: LABELS[id] ?? WORKFLOW_CONDITION_LABELS[id], kind: "boolean", section: "school" }

const workflowQuestion = (id: string, standard: readonly StepCond[]): Question => {
  if (id === "food") return { id, label: "Food", kind: "select", options: standard.some(condition => PROVIDER_CONDITIONS.has(condition)) ? FOOD_PROVIDERS : FOOD_YES_NO, section: "workflow" }
  if (id === "funding" && standard.some(condition => SOURCE_CONDITIONS.has(condition))) return { id, label: "Funding", kind: "select", options: FUNDING_SOURCES, section: "workflow" }
  return { id, label: LABELS[id] ?? WORKFLOW_CONDITION_LABELS[id as StepCond] ?? id, kind: "boolean", section: "workflow" }
}

type QuestionContent = Pick<WorkflowTemplateContent, "customConditions" | "eventQuestionSettings">

/** Every configurable intake question, with unchanged defaults for templates saved before this setting existed. */
export function workflowQuestionCatalog(version: QuestionContent): Question[] {
  const all = [...WORKFLOW_ORDER.map(id => workflowQuestion(id, [])),
    ...(version.customConditions ?? []).map(item => ({ id: `${CUSTOM_QUESTION_PREFIX}${item.id}`, label: item.label, kind: "boolean" as const, section: "workflow" as const }))]
  const byId = new Map(all.map(question => [question.id, question]))
  const settings = Array.isArray(version.eventQuestionSettings) ? version.eventQuestionSettings : []
  const ordered = settings.flatMap(setting => {
    const question = setting && byId.get(setting.id)
    if (!question || typeof setting.common !== "boolean") return []
    byId.delete(setting.id)
    return [{ ...question, common: setting.common, ...(setting.removed === true && !question.id.startsWith(CUSTOM_QUESTION_PREFIX) ? { removed: true } : {}) }]
  })
  return [...ordered, ...byId.values()]
}

export function workflowQuestionSettingsError(version: QuestionContent): string | null {
  const settings = version.eventQuestionSettings
  if (settings === undefined) return null
  if (!Array.isArray(settings)) return "Choose valid event questions."
  const allowed = new Set(workflowQuestionCatalog({ customConditions: version.customConditions }).map(question => question.id))
  const seen = new Set<string>()
  for (const row of settings) {
    if (!row || typeof row !== "object" || typeof row.id !== "string" || !allowed.has(row.id) || seen.has(row.id)
      || typeof row.common !== "boolean" || Object.keys(row).some(key => key !== "id" && key !== "common" && key !== "removed")
      || (row.removed !== undefined && (row.removed !== true || row.id.startsWith(CUSTOM_QUESTION_PREFIX)))) return "Choose valid event questions."
    seen.add(row.id)
  }
  return null
}

export const questionSettingsOf = (version: QuestionContent): WorkflowQuestionSetting[] =>
  workflowQuestionCatalog(version).map(({ id, common, removed }) => ({ id, common: common !== false, ...(removed ? { removed: true as const } : {}) }))

/** The event-form questions a task condition depends on ("usgFood" needs Food and Funding). Custom conditions are `custom:<id>`. */
export const conditionQuestionIds = (condition: StepCond): readonly string[] => FACTS[condition] ?? []

/** The form's questions for this version: questions the workflow uses and the fixed ASU requirements. */
export function templateQuestions(version: Pick<WorkflowTemplateContent, "kind" | "steps" | "branches" | "customConditions" | "eventQuestionSettings">): { workflow: Question[]; school: Question[] } {
  const used = usedConditions(version)
  const facts = new Set(used.standard.flatMap(condition => FACTS[condition]))
  const custom = new Set(used.custom.map(id => `${CUSTOM_QUESTION_PREFIX}${id}`))
  const workflow = workflowQuestionCatalog(version).filter(question => facts.has(question.id) || custom.has(question.id))
    // A deleted built-in question that a task uses again is still asked: the task depends on its answer.
    .map(question => question.id.startsWith(CUSTOM_QUESTION_PREFIX) ? question : { ...workflowQuestion(question.id, used.standard), common: question.common })
  return { workflow, school: SCHOOL_IDS.map(schoolQuestion) }
}

/** The current answer to one question, as the form control shows it. */
export function questionValue(question: Question, answers: IntakeAnswers): string | boolean {
  if (question.id.startsWith(CUSTOM_QUESTION_PREFIX)) return answers.customChecks[question.id.slice(CUSTOM_QUESTION_PREFIX.length)] === true
  if (question.id === "venue") return answers.venue
  if (question.id === "food") {
    if (answers.food === "none") return "no"
    if (answers.food === "tbd") return "yes"
    return question.options?.some(option => option.value === answers.food) ? answers.food : "yes"
  }
  if (question.id === "funding") return question.kind === "select" ? answers.funding : answers.checks.funding === true || answers.funding !== "none"
  if (question.id === "speaker") return answers.speaker
  return answers.checks[question.id as EventCheck] === true
}

/** One answer applied to the form's answers. Linked facts move together, so a single question never disagrees with a hidden one. */
export function answerQuestion(answers: IntakeAnswers, question: Question, value: string | boolean): IntakeAnswers {
  const on = value === true
  if (question.id.startsWith(CUSTOM_QUESTION_PREFIX)) return { ...answers, customChecks: { ...answers.customChecks, [question.id.slice(CUSTOM_QUESTION_PREFIX.length)]: on } }
  if (question.id === "venue") return value === "campus" || value === "offcampus" ? { ...answers, venue: value } : answers
  if (question.id === "food") {
    const food: Event["food"] = value === "no" ? "none" : value === "yes" ? (!question.options?.some(option => option.value === "dining") && answers.food !== "none" ? answers.food : "tbd") : FOODS.includes(value as Event["food"]) ? value as Event["food"] : answers.food
    return { ...answers, food, checks: { ...answers.checks, ...foodChecks(food) } }
  }
  if (question.id === "funding") {
    if (question.kind === "select") return FUNDINGS.includes(value as Event["funding"]) ? { ...answers, funding: value as Event["funding"], checks: { ...answers.checks, funding: value !== "none" } } : answers
    return { ...answers, funding: on ? answers.funding : "none", checks: { ...answers.checks, funding: on } }
  }
  if (question.id === "speaker") return { ...answers, speaker: on, checks: { ...answers.checks, speaker: on } }
  return { ...answers, checks: { ...answers.checks, [question.id]: on } }
}
const foodChecks = (food: Event["food"]): EventChecks => ({ food: food !== "none", externalFood: food === "offsite", onsiteFood: food === "onsite" })

/**
 * The answers as they are saved: only the asked checks, the food facts derived from the food answer, and only this version's
 * custom conditions. A fact the template does not ask about cannot add a task through a stale or AI-filled tick.
 */
export function normalizeAnswers(answers: IntakeAnswers, questions: { workflow: Question[]; school: Question[] }, version: Pick<WorkflowTemplateContent, "customConditions">): IntakeAnswers {
  const asked = [...questions.workflow, ...questions.school]
  const checks: EventChecks = {}
  for (const question of asked) if (question.kind === "boolean" && !question.id.startsWith(CUSTOM_QUESTION_PREFIX) && question.id !== "speaker" && question.id !== "funding" && answers.checks[question.id as EventCheck] === true) checks[question.id as EventCheck] = true
  const fundingQuestion = asked.find(question => question.id === "funding")
  const fundingOn = fundingQuestion ? questionValue(fundingQuestion, answers) : answers.funding !== "none"
  const funding = fundingQuestion?.kind === "boolean" && fundingOn !== true ? "none" : answers.funding
  const derived: EventChecks = { ...foodChecks(answers.food), speaker: answers.speaker, funding: fundingQuestion?.kind === "select" ? answers.funding !== "none" : fundingOn === true }
  for (const [key, on] of Object.entries(derived) as [EventCheck, boolean][]) if (on) checks[key] = true
  const ids = new Set((version.customConditions ?? []).map(item => item.id))
  const customChecks = Object.fromEntries(Object.entries(answers.customChecks).filter(([id, on]) => on === true && ids.has(id)).map(([id]) => [id, true]))
  return { ...answers, funding, checks, customChecks }
}

/** A step's custom condition is met only by a yes answer. A step is required when its branch, its cond and its custom condition all hold. */
export function stepRequired(step: StepTemplate, event: Event, branches?: readonly WorkflowBranch[]): boolean {
  const definitions = resolveBranches([step], branches)
  if (!branchMatchesEvent(event, branchOf(step, definitions))) return false
  if (step.cond !== undefined && !(isWorkflowCondition(step.cond) && CONDITIONS[step.cond](event))) return false
  return customCondMet(step, event)
}

/** Approval tasks are not bypassed silently. There is no approval flag on a step, so its key or title decides. */
export const isApprovalStep = (step: Pick<StepTemplate, "key" | "title">): boolean => /approv/i.test(step.key) || /\bapprov/i.test(step.title)

export interface TaskRef { key: string; title: string }
export interface RewiredWait { task: TaskRef; skipped: TaskRef; waitsFor: TaskRef[] }
export interface FlaggedWait { task: TaskRef; skipped: TaskRef; reason: "asu" | "approval" }
export interface EventTaskPlan { tasks: TaskRef[]; notNeeded: TaskRef[]; rewired: RewiredWait[]; flagged: FlaggedWait[] }

/**
 * What a new event would get from this version (skip-through rule). A task left out because its condition is false passes its
 * own active prerequisites on to the tasks that waited for it, transitively; this is the generator's behavior for every
 * version. When a skipped prerequisite is an ASU-rule or approval task, the wait is also returned in `flagged` so the form can
 * show it before Create. Uses the same step selection as instantiateWorkflowTemplate, so the preview cannot disagree with it.
 */
export function eventTaskPlan(version: Pick<WorkflowTemplateContent, "kind" | "steps" | "branches" | "milestoneGraph">, event: Event): EventTaskPlan {
  const steps = generationSteps(version)
  const ref = (step: StepTemplate): TaskRef => ({ key: step.key, title: step.title })
  const kept = stepsFor({ ...event, checks: event.checks ?? {} }, steps, version.branches, { ...(version.kind === "custom" ? { requireCore: false } : {}), restoreMissingCore: false })
  const included = new Set(kept.map(step => step.key)), byKey = new Map(steps.map(step => [step.key, step]))
  const rewired: RewiredWait[] = [], flagged: FlaggedWait[] = []
  for (const step of steps.filter(item => included.has(item.key))) {
    for (const dependency of new Set(step.dependsOn ?? [])) {
      const skipped = byKey.get(dependency)
      if (!skipped || included.has(dependency)) continue
      const waitsFor = new Set<string>(), seen = new Set<string>()
      const walk = (key: string) => {
        if (seen.has(key)) return
        seen.add(key)
        const current = byKey.get(key)
        if (!current) return
        if (included.has(key)) { waitsFor.add(key); return }
        const reason = isAsuStep(current) ? "asu" : isApprovalStep(current) ? "approval" : null
        if (reason && !flagged.some(item => item.task.key === step.key && item.skipped.key === key)) flagged.push({ task: ref(step), skipped: ref(current), reason })
        for (const parent of current.dependsOn ?? []) walk(parent)
      }
      walk(dependency)
      rewired.push({ task: ref(step), skipped: ref(skipped), waitsFor: [...waitsFor].map(key => ref(byKey.get(key)!)) })
    }
  }
  return { tasks: steps.filter(step => included.has(step.key)).map(ref), notNeeded: steps.filter(step => !included.has(step.key)).map(ref), rewired, flagged }
}

/* Custom conditions: helpers for the template editor. They return new content and never change a saved version. */

/** Null when the list is valid: at most 12, ids unique and well formed, labels 1 to 60 characters and unique (ignoring case). */
export function customConditionsError(value: unknown): string | null {
  if (value === undefined) return null
  if (!Array.isArray(value) || value.length > MAX_CUSTOM_CONDITIONS) return `Use at most ${MAX_CUSTOM_CONDITIONS} custom conditions.`
  const ids = new Set<string>(), labels = new Set<string>()
  for (const item of value) {
    if (!item || typeof item !== "object" || typeof item.id !== "string" || !customIdPattern.test(item.id) || isWorkflowCondition(item.id) || ids.has(item.id)) return "Each custom condition needs a unique valid ID."
    if (typeof item.label !== "string" || !item.label.trim() || item.label.length > MAX_CUSTOM_CONDITION_LABEL) return `Name each custom condition in 1 to ${MAX_CUSTOM_CONDITION_LABEL} characters.`
    const label = item.label.trim().toLowerCase()
    if (labels.has(label)) return "Give each custom condition a different name."
    ids.add(item.id); labels.add(label)
  }
  return null
}

export const tidyQuestionLabel = (label: string) => label.trim().replace(/\?+$/, "").trim()

function customQuestionNameError(label: string): string | null {
  const name = tidyQuestionLabel(label).toLowerCase()
  const reserved = [...workflowQuestionCatalog({}), ...SCHOOL_IDS.map(schoolQuestion), ...conditionOptions({})]
  return reserved.some(question => tidyQuestionLabel(question.label).toLowerCase() === name) ? "Use the existing event question instead." : null
}

/** Adds a condition with the next free id (`cc-1`, `cc-2`, …). Returns the content unchanged with an error when it would be invalid. */
export function addCustomCondition<T extends Pick<WorkflowTemplateContent, "customConditions">>(content: T, label: string): { content: T; id: string | null; error: string | null } {
  const list = content.customConditions ?? []
  let n = list.length + 1
  while (list.some(item => item.id === `cc-${n}`)) n++
  const id = `cc-${n}`, next = [...list, { id, label: tidyQuestionLabel(label) }]
  const error = customQuestionNameError(label) ?? customConditionsError(next)
  return error ? { content, id: null, error } : { content: { ...content, customConditions: next }, id, error: null }
}

export function renameCustomCondition<T extends Pick<WorkflowTemplateContent, "customConditions">>(content: T, id: string, label: string): { content: T; error: string | null } {
  const list = content.customConditions ?? []
  if (!list.some(item => item.id === id)) return { content, error: "This custom condition no longer exists." }
  const next = list.map(item => item.id === id ? { ...item, label: tidyQuestionLabel(label) } : item)
  const error = customQuestionNameError(label) ?? customConditionsError(next)
  return error ? { content, error } : { content: { ...content, customConditions: next }, error: null }
}

/** Removes a condition and clears it from every task, so those tasks apply to every event again (subject to their other conditions). */
export function removeCustomCondition<T extends WorkflowTemplateContent>(content: T, id: string): T {
  if (!(content.customConditions ?? []).some(item => item.id === id)) return content
  const customConditions = content.customConditions!.filter(item => item.id !== id)
  const steps = content.steps.map(step => {
    if (step.customCond !== id) return step
    const { customCond: _drop, ...rest } = step
    void _drop
    return rest
  })
  const { customConditions: _old, ...rest } = content
  void _old
  const eventQuestionSettings = content.eventQuestionSettings?.filter(setting => setting.id !== `${CUSTOM_QUESTION_PREFIX}${id}`)
  return { ...rest, ...(customConditions.length ? { customConditions } : {}), ...(eventQuestionSettings ? { eventQuestionSettings } : {}), steps } as T
}

export interface ConditionOption { value: string; label: string; kind: "standard" | "custom" }
/** Every condition a task in this content can use: the standard ones, then this template's own. */
export function conditionOptions(content: Pick<WorkflowTemplateContent, "customConditions">): ConditionOption[] {
  return [
    ...(Object.entries(WORKFLOW_CONDITION_LABELS) as [StepCond, string][]).map(([value, label]) => ({ value, label, kind: "standard" as const })),
    ...(content.customConditions ?? []).map(item => ({ value: item.id, label: item.label, kind: "custom" as const })),
  ]
}
