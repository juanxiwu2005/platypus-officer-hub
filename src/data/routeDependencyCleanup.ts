import type { DemoState, StepTemplate, WorkflowMilestoneGraph, WorkflowTemplate, WorkflowTemplateContent } from "./types"
import { workflowMilestoneSteps } from "../engine/workflowMilestones"

/**
 * One-time cleanup of Waits for that the old team routes produced (DECISIONS.md §1.4, REVIEW.md §4, Juanxi 2026-12-05).
 *
 * Until 2026-12-05, adopting deadline groups (adoptDeadlineGroups) copied every prerequisite that a team route or the main
 * line implied into the task's explicit `dependsOn`, appended after the task's own Waits for, and set
 * `routeDependencies: false`. Nothing marked which entries were copied, and no per-edge edit history is stored, so the
 * copied links are recognized by this rule. Within one template, its saved versions and then its draft are read in order.
 * A run of contents with `routeDependencies: false` is one adoption; the content just before it, still on routes, is the
 * baseline. A Waits for "task T waits for P" is removed from an adopted content only when all of these hold:
 *   1. a baseline exists and has both T and P, and T's own Waits for in the baseline did not include P
 *      (so it is not a link a person or the preset set before the adoption);
 *   2. the routes and main line of the first adopted content would make T wait for P
 *      (adoption leaves routes untouched, so that content shows the route the adoption copied from);
 *   3. the link is present in every adopted content from the first one up to this one
 *      (a link that was removed and later added again was added by a person).
 * Everything else is kept. Limits: a person who, before the adoption and without saving a version in between, added a
 * link that the route also implied, or who kept or re-created such a link only in the same unsaved draft, cannot be told
 * apart and loses it. A template with no route-mode content before its adoption (adopted before its first save, or
 * copied from an adopted template) has no baseline, so nothing is removed from it. These limits only ever keep a link.
 *
 * Templates only: an event's own workflow snapshot and its tasks' dependencies are never touched, because people are
 * already working on those tasks and the event keeps the version it was approved with. Events created afterwards from a
 * cleaned version get the cleaned dependencies.
 *
 * Each cleaned content is marked `routeLinksCleared: true`, and adoption sets the same mark since it stopped copying
 * route links, so the cleanup runs once per content and never touches a link a person adds afterwards. It runs when a
 * saved club loads in the browser and before every reducer action, which is also the server path (applyForPerson).
 */

type Content = WorkflowTemplateContent
const adopted = (content: Content): boolean => content?.milestoneGraph?.routeDependencies === false
const pending = (content: Content): boolean => adopted(content) && content.milestoneGraph!.routeLinksCleared !== true
const contentsOf = (template: WorkflowTemplate): Content[] => [...(Array.isArray(template?.versions) ? template.versions : []), ...(template?.draft ? [template.draft] : [])]
const link = (task: string, prerequisite: string) => `${task}\u0000${prerequisite}`
const linksOf = (content: Content) => new Set(content.steps.flatMap(step => (step.dependsOn ?? []).map(id => link(step.key, id))))
const intersect = (a: ReadonlySet<string>, b: ReadonlySet<string>) => new Set([...a].filter(item => b.has(item)))

/** The prerequisites the team routes and main line of `graph` imply for each task, explicit Waits for left out. */
export function routeImpliedLinks(steps: readonly StepTemplate[], graph: WorkflowMilestoneGraph): Map<string, Set<string>> {
  const { routeDependencies: _mode, routeLinksCleared: _cleared, ...routed } = graph
  void _mode; void _cleared
  return new Map(workflowMilestoneSteps(steps.map(step => ({ ...step, dependsOn: [] })), routed).map(step => [step.key, new Set(step.dependsOn ?? [])]))
}

/** Rules 1 and 2 above, for the first adopted content after `baseline`. */
function routeCopies(baseline: Content | null, first: Content): Set<string> {
  if (!baseline) return new Set()
  const before = new Map(baseline.steps.map(step => [step.key, new Set(step.dependsOn ?? [])]))
  const routes = routeImpliedLinks(first.steps, first.milestoneGraph!)
  const found = new Set<string>()
  for (const step of first.steps) {
    const own = before.get(step.key)
    if (!own) continue
    for (const id of step.dependsOn ?? []) if (before.has(id) && !own.has(id) && routes.get(step.key)?.has(id)) found.add(link(step.key, id))
  }
  return found
}

/** One template's versions and draft, cleaned and marked. Returns the same object when nothing is pending. */
export function cleanTemplateRouteLinks(template: WorkflowTemplate): WorkflowTemplate {
  const contents = contentsOf(template)
  if (!contents.some(pending)) return template
  let baseline: Content | null = null
  let run: { copies: Set<string>; continuous: Set<string> } | null = null
  const cleaned = contents.map(content => {
    if (!adopted(content)) { baseline = content; run = null; return content }
    const present = linksOf(content)
    if (!run) run = { copies: routeCopies(baseline, content), continuous: present }
    else run.continuous = intersect(run.continuous, present)
    if (!pending(content)) return content
    const remove = intersect(run.copies, run.continuous)
    const steps = remove.size ? content.steps.map(step => {
      const kept = (step.dependsOn ?? []).filter(id => !remove.has(link(step.key, id)))
      return kept.length === (step.dependsOn ?? []).length ? step : { ...step, dependsOn: kept }
    }) : content.steps
    return { ...content, steps, milestoneGraph: { ...content.milestoneGraph!, routeLinksCleared: true as const } }
  })
  const versions = cleaned.slice(0, Array.isArray(template.versions) ? template.versions.length : 0) as WorkflowTemplate["versions"]
  return { ...template, versions, ...(template.draft ? { draft: cleaned.at(-1) as WorkflowTemplate["draft"] } : {}) }
}

/** The club with every stored workflow template cleaned (see above). Returns the same object when nothing is pending. */
export function withoutRouteDerivedDependencies(s: DemoState): DemoState {
  const templates = s?.org?.workflowTemplates
  if (!Array.isArray(templates) || !templates.some(template => contentsOf(template).some(pending))) return s
  const next = templates.map(template => {
    // A malformed saved template is left exactly as it is rather than stopping every action.
    try { return cleanTemplateRouteLinks(template) } catch { return template }
  })
  return next.every((template, index) => template === templates[index]) ? s : { ...s, org: { ...s.org, workflowTemplates: next } }
}
