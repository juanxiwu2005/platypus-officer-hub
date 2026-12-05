import { describe, expect, it } from "vitest"
import { getWorkflowTemplates, workflowTemplateRunError } from "../data/workflowTemplates"
import { seedDemo } from "../data/seed"
import { orgSteps } from "../engine/playbooks"
import { sameJson, stableJson } from "../lib/sameJson"

/** What Postgres `jsonb` does to object keys: shorter keys first, then bytewise. Values and array order are kept. */
function throughJsonb<T>(value: T): T {
  const walk = (v: unknown): unknown => Array.isArray(v) ? v.map(walk)
    : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0)).map(k => [k, walk((v as Record<string, unknown>)[k])]))
    : v
  return walk(JSON.parse(JSON.stringify(value))) as T
}

describe("club records that went through the server's jsonb storage", () => {
  it("still create events from the standard workflow (reported: “School deadlines come from the rule engine.”)", () => {
    const base = seedDemo(undefined, "v2")
    const saved = throughJsonb({ ...base, org: { ...base.org, eventWorkflow: { steps: orgSteps(base), updatedOn: base.today } } })
    const standard = getWorkflowTemplates(saved)[0]
    expect(workflowTemplateRunError(saved, standard.versions.at(-1)!)).toBeNull()
  })

  it("still refuse a school-rule deadline the template invented", () => {
    const base = seedDemo(undefined, "v2")
    const steps = orgSteps(base).map(step => step.key === "registry" ? { ...step, anchor: { kind: "rule" as const, ruleId: "R01", days: 3, unit: "calendar" as const } } : step)
    const s = throughJsonb({ ...base, org: { ...base.org, eventWorkflow: { steps, updatedOn: base.today } } })
    expect(workflowTemplateRunError(s, getWorkflowTemplates(s)[0].versions.at(-1)!)).toBe("School deadlines come from the rule engine.")
  })

  it("sameJson ignores key order but not values or array order", () => {
    expect(sameJson({ kind: "rule", ruleId: "R01", days: 14 }, { days: 14, kind: "rule", ruleId: "R01" })).toBe(true)
    expect(sameJson({ a: [1, { x: 1, y: 2 }] }, { a: [1, { y: 2, x: 1 }] })).toBe(true)
    expect(sameJson({ days: 14 }, { days: 30 })).toBe(false)
    expect(sameJson([1, 2], [2, 1])).toBe(false)
    expect(sameJson({ a: undefined, b: 1 }, { b: 1 })).toBe(true)
    expect(sameJson(null, undefined)).toBe(false)
    expect(stableJson({ b: 1, a: 2 })).toBe('{"a":2,"b":1}')
  })
})
