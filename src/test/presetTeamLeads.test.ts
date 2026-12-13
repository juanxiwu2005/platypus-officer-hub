// The Platypus preset's tasks follow the team lead (Juanxi 2026-12-12, "switch them all to the team lead"): no preset task keeps a
// fixed owner, so each one goes to the Team lead picked for its team when an event is created. Fictional data only.
import { createHash } from "node:crypto"
import { describe, expect, it } from "vitest"
import { seedDemo } from "../data/seed"
import { reducer } from "../data/store"
import { withTeamDefaultOwners } from "../data/teamTaskOwner"
import { effectiveStepTeams, getWorkflowTemplate, getWorkflowTemplates, hasUnsavedWorkflowChanges, instantiateWorkflowTemplate, originalWorkflowPreset, restoreWorkflowPreset, STANDARD_WORKFLOW_TEMPLATE_ID, withStandardTemplateName, workflowDraftHead } from "../data/workflowTemplates"
import { ensureWorkflowPresetTeams, presetWorkflowStepTeams } from "../data/workflowTeamDefaults"
import { EVENT_STEPS } from "../engine/playbooks"
import { withOwners } from "../engine/workflow"
import { addDays } from "../lib/dates"
import { stableJson } from "../lib/sameJson"
import { applyForPerson } from "../server/core"
import type { DemoState, Event, StepTemplate, WorkflowTemplate } from "../data/types"

const base = ensureWorkflowPresetTeams(seedDemo(undefined, "v2"))
const teamId = (name: string) => base.org.workflowTeams!.find(team => team.name === name)!.id
const ops = teamId("Operations"), finance = teamId("Finance")
const step = (key: string, extra: Partial<StepTemplate> = {}): StepTemplate => ({ key, title: `Fictional ${key}`, fn: "programs", ownerRoleId: "r-events", phase: "prepare", estDays: 1, tier: "light", dependsOn: [], why: "", source: "Fictional fixture", ...extra })
const followsLead = (item: StepTemplate) => item.teamDefaultOwner === true && !item.ownerRoleId
const event = (id: string, teamLeads?: Record<string, string>) => ({ id, name: "Fictional Pitch Night", date: addDays(base.today, 60), funding: "usg", createdOn: base.today, ...(teamLeads ? { teamLeads } : {}) }) as unknown as Event

/** The preset as a club saved it before this change: every task with a fixed owner, in a saved version and its draft. */
function savedBefore(s: DemoState): DemoState {
  const steps = withOwners(structuredClone(EVENT_STEPS), s.roles), stepTeams = presetWorkflowStepTeams(s, steps)
  const content = { name: "General event", kind: "standard" as const, steps, teamMap: { version: 1 as const, workflowId: STANDARD_WORKFLOW_TEMPLATE_ID, stepTeams } }
  const custom: WorkflowTemplate = { id: "fixture-custom", updatedOn: s.today, versions: [{ ...content, name: "Fictional custom", kind: "custom", teamMap: { ...content.teamMap, workflowId: "fixture-custom" }, version: 1, savedOn: s.today }] }
  const standard: WorkflowTemplate = { id: STANDARD_WORKFLOW_TEMPLATE_ID, updatedOn: s.today, versions: [{ ...content, version: 1, savedOn: s.today }], draft: { ...structuredClone(content), name: "General event (edited)", baseVersion: 1 } }
  return { ...s, org: { ...s.org, workflowTemplates: [standard, custom] } }
}

describe("withTeamDefaultOwners", () => {
  it("drops the fixed owner of every task on a team, keeps its function, and leaves a task with no team as it is", () => {
    const steps = [step("a"), step("b", { ownerRoleId: null, teamDefaultOwner: true }), step("c", { fn: "finance", ownerRoleId: "r-fin" }), step("d", { ownerRoleId: "r-sec", teamDefaultOwner: true })]
    const next = withTeamDefaultOwners(steps, { a: "team-1", b: "team-1", d: "team-2" })
    expect(next[0]).toEqual({ ...steps[0], ownerRoleId: null, teamDefaultOwner: true })
    expect(next[0].fn).toBe("programs")
    expect(next[1]).toBe(steps[1])
    expect(next[2]).toBe(steps[2])
    expect(next[3]).toEqual({ ...steps[3], ownerRoleId: null, teamDefaultOwner: true })
  })
  it("returns the same array when nothing changes, so it is idempotent", () => {
    const steps = [step("a", { ownerRoleId: null, teamDefaultOwner: true }), step("b")]
    expect(withTeamDefaultOwners(steps, { a: "team-1" })).toBe(steps)
    const once = withTeamDefaultOwners([step("a")], { a: "team-1" })
    expect(withTeamDefaultOwners(once, { a: "team-1" })).toBe(once)
  })
})

describe("a fresh club's Platypus preset", () => {
  it("has every task follow its team lead, and keeps every task's team in its team map", () => {
    const version = getWorkflowTemplates(base).find(template => template.id === STANDARD_WORKFLOW_TEMPLATE_ID)!.versions[0]
    expect(version.steps.length).toBeGreaterThan(1)
    expect(version.steps.every(followsLead)).toBe(true)
    expect(version.steps.every(item => !!version.teamMap?.stepTeams[item.key])).toBe(true)
    expect(effectiveStepTeams(base, version)).toEqual(version.teamMap!.stepTeams)
    expect(version.steps.find(item => item.key === "budget")!.fn).toBe("finance")
  })
  it("keeps the owner of a task whose team comes only from that owner, or that has no team, when not every task has a team", () => {
    const steps = [...EVENT_STEPS, step("fixture-owned", { custom: true }), step("fixture-loose", { fn: "secretary", ownerRoleId: "r-sec", custom: true })]
    // The Secretary is on no team, so the loose task has none; the owned task's team comes from the Events lead's team.
    const s = { ...base, org: { ...base.org, eventWorkflow: { ...base.org.eventWorkflow!, steps }, workflowRoleTeams: { ...base.org.workflowRoleTeams, "r-sec": "" } } }
    const version = getWorkflowTemplates(s)[0].versions[0]
    expect(version.teamMap).toBeUndefined()
    expect(version.steps.filter(item => EVENT_STEPS.some(original => original.key === item.key)).every(followsLead)).toBe(true)
    expect(version.steps.find(item => item.key === "fixture-owned")).toMatchObject({ ownerRoleId: "r-events" })
    expect(version.steps.find(item => item.key === "fixture-loose")).toMatchObject({ ownerRoleId: "r-sec" })
    expect(effectiveStepTeams(s, version)["fixture-owned"]).toBe(ops)
    expect(effectiveStepTeams(s, version).plan).toBe(ops)
  })
  it("gives each task of a new event to the Team lead chosen for its team, else to the team's default lead", () => {
    const led = instantiateWorkflowTemplate(base, event("fixture-led", { [ops]: "maya" }), { templateId: STANDARD_WORKFLOW_TEMPLATE_ID })
    expect(led.error).toBeUndefined()
    const opsTasks = led.nodes.filter(node => node.teamId === ops)
    expect(opsTasks.length).toBeGreaterThan(1)
    expect(opsTasks.every(node => node.ownerId === "maya")).toBe(true)
    const plain = instantiateWorkflowTemplate(base, event("fixture-plain"), { templateId: STANDARD_WORKFLOW_TEMPLATE_ID })
    expect(new Set(plain.nodes.filter(node => node.teamId === ops).map(node => node.ownerId))).toEqual(new Set(["jordan"]))
    expect(plain.nodes.filter(node => node.teamId === finance).every(node => node.ownerId === "maya")).toBe(true)
  })
  it("Restore Platypus preset brings back tasks that follow the team lead", () => {
    const preset = originalWorkflowPreset(base, 1)
    expect(preset.steps.every(followsLead)).toBe(true)
    expect(Object.keys(preset.teamMap!.stepTeams).sort()).toEqual(preset.steps.map(item => item.key).sort())
    const saved = savedBefore(base)
    const restored = getWorkflowTemplate(restoreWorkflowPreset(saved, STANDARD_WORKFLOW_TEMPLATE_ID), STANDARD_WORKFLOW_TEMPLATE_ID)!
    expect(restored.draft!.name).toBe("General event")
    expect(restored.draft!.steps.every(followsLead)).toBe(true)
  })
})

describe("a preset a club saved before, with fixed owners", () => {
  const saved = savedBefore(base)
  it("reads with every task following its team lead, in its saved versions and its draft; custom templates keep their owners", () => {
    const templates = getWorkflowTemplates(saved)
    const standard = templates.find(template => template.id === STANDARD_WORKFLOW_TEMPLATE_ID)!
    expect(standard.versions[0].steps.every(followsLead)).toBe(true)
    expect(standard.draft!.steps.every(followsLead)).toBe(true)
    expect(standard.versions[0].teamMap).toEqual(saved.org.workflowTemplates![0].versions[0].teamMap)
    // The school-required tasks follow the same rule.
    expect(followsLead(standard.versions[0].steps.find(item => item.key === "purchaseRequest")!)).toBe(true)
    const custom = templates.find(template => template.id === "fixture-custom")!
    expect(custom.versions[0].steps).toEqual(saved.org.workflowTemplates![1].versions[0].steps)
    expect(custom.versions[0].steps.some(item => item.ownerRoleId)).toBe(true)
    // An unchanged draft still reads as unchanged.
    const unchanged = { ...saved, org: { ...saved.org, workflowTemplates: [{ ...saved.org.workflowTemplates![0], draft: { ...structuredClone(saved.org.workflowTemplates![0].versions[0]), baseVersion: 1 } }] } }
    expect(hasUnsavedWorkflowChanges(getWorkflowTemplate(unchanged, STANDARD_WORKFLOW_TEMPLATE_ID)!)).toBe(false)
  })
  it("is converted once when the club loads, and loading again changes nothing", () => {
    const loaded = withStandardTemplateName(saved)
    expect(loaded).not.toBe(saved)
    expect(loaded.org.workflowTemplates![0].versions[0].steps.every(followsLead)).toBe(true)
    expect(loaded.org.workflowTemplates![1]).toBe(saved.org.workflowTemplates![1])
    expect(withStandardTemplateName(loaded)).toBe(loaded)
    expect(withStandardTemplateName(base)).toBe(base)
  })
  it("does not change an event that already exists", () => {
    const made = instantiateWorkflowTemplate(saved, event("fixture-old"), { templateId: STANDARD_WORKFLOW_TEMPLATE_ID })
    // An event made before this change: its own copy of the workflow names the owners.
    const fixed = { ...made.event, workflowRun: { ...made.event.workflowRun!, snapshot: { ...made.event.workflowRun!.snapshot, steps: withOwners(structuredClone(EVENT_STEPS), base.roles) } } }
    const before = { ...saved, events: [...saved.events, fixed], nodes: [...saved.nodes, ...made.nodes] }
    const loaded = withStandardTemplateName(before)
    expect(loaded.events).toBe(before.events)
    expect(loaded.nodes).toBe(before.nodes)
  })
  it("gives a new event's tasks to the chosen Team lead", () => {
    const made = instantiateWorkflowTemplate(saved, event("fixture-new", { [finance]: "jordan" }), { templateId: STANDARD_WORKFLOW_TEMPLATE_ID, templateVersion: 1 })
    expect(made.error).toBeUndefined()
    expect(made.nodes.filter(node => node.teamId === finance).every(node => node.ownerId === "jordan")).toBe(true)
  })
  it("gives the browser and the server the same draft digest, so an edit is not refused as a conflict", () => {
    // The browser's view (read through getWorkflowTemplates) of data still stored with fixed owners.
    const view = getWorkflowTemplate(saved, STANDARD_WORKFLOW_TEMPLATE_ID)!
    const head = workflowDraftHead(view)
    const expected = { version: head.version, digest: createHash("sha256").update(stableJson(head.draft)).digest("hex") }
    const draft = { ...view.draft!, name: "Fictional general event" }
    const result = applyForPerson(saved, "alex", [{ type: "saveWorkflowTemplateDraft", id: STANDARD_WORKFLOW_TEMPLATE_ID, draft, expected }])
    expect(result.refused).toEqual([])
    const stored = result.state.org.workflowTemplates!.find(template => template.id === STANDARD_WORKFLOW_TEMPLATE_ID)!
    expect(stored.draft!.name).toBe("Fictional general event")
    expect(stored.versions[0].steps.every(followsLead)).toBe(true)
    // The browser's reducer makes the same change.
    expect(getWorkflowTemplate(reducer(saved, { type: "saveWorkflowTemplateDraft", id: STANDARD_WORKFLOW_TEMPLATE_ID, draft }), STANDARD_WORKFLOW_TEMPLATE_ID)!.draft).toEqual(stored.draft)
  })
})
