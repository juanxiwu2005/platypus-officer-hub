import { describe, expect, it } from "vitest"
import { seedDemo } from "../data/seed"
import { ensureWorkflowPresetTeams } from "../data/workflowTeamDefaults"
import { instantiateWorkflowTemplate, PRESET_WORKFLOW_TEMPLATE_IDS, workflowTemplateDraftError, workflowTemplateRunError } from "../data/workflowTemplates"
import { PRESET_WORKFLOW_DEFINITIONS, PRESET_WORKFLOW_IDS, presetWorkflowTemplates } from "../data/workflowPresetTemplates"
import { workflowMilestoneGraphError, taskCalendarOffset } from "../engine/workflowMilestones"
import { isAsuStep } from "../engine/workflowPolicy"
import type { DemoState, Event } from "../data/types"
import { addDays } from "../lib/dates"

const club = (): DemoState => ensureWorkflowPresetTeams(seedDemo(undefined, "v2"))

describe("preset event workflows", () => {
  it("offers four presets with the approved task counts", () => {
    expect(PRESET_WORKFLOW_IDS).toEqual(["preset-social", "preset-showcase", "preset-competition", "preset-trip"])
    // The always-loaded id list (used by the picker) matches the lazily loaded definitions.
    expect(PRESET_WORKFLOW_TEMPLATE_IDS).toEqual(PRESET_WORKFLOW_IDS)
    expect(PRESET_WORKFLOW_DEFINITIONS.map(item => item.tasks.length)).toEqual([18, 36, 34, 29])
    expect(presetWorkflowTemplates(club()).map(item => item.versions[0].name)).toEqual(["Social or general meeting (ASU detailed)", "Showcase or gala (ASU detailed)", "Competition or hackathon (ASU detailed)", "Trip, retreat or conference travel (ASU detailed)"])
  })

  it("passes the template and run checks for a club", () => {
    const s = club()
    const teamIds = new Set((s.org.workflowTeams ?? []).map(team => team.id))
    for (const template of presetWorkflowTemplates(s)) {
      const version = template.versions[0]
      expect(workflowTemplateDraftError(version, s.roles, true), template.id).toBeNull()
      expect(workflowMilestoneGraphError(version.milestoneGraph, version.steps, teamIds), template.id).toBeNull()
      expect(workflowTemplateRunError(s, version), template.id).toBeNull()
    }
  })

  it("gives every task to its team lead, not a fixed role, and keeps its days of work", () => {
    for (const template of presetWorkflowTemplates(club())) {
      for (const step of template.versions[0].steps) {
        expect(step.teamDefaultOwner, `${template.id} ${step.key}`).toBe(true)
        expect(step.ownerRoleId, `${template.id} ${step.key}`).toBeUndefined()
        expect(step.estDays, `${template.id} ${step.key}`).toBeGreaterThan(0)
      }
    }
  })

  it("puts each club task on a deadline group and keeps school deadlines on their rules", () => {
    for (const template of presetWorkflowTemplates(club())) {
      const { steps, milestoneGraph: graph } = template.versions[0]
      const groups = new Set([...graph!.deadlineGroups!.map(group => group.anchor ? graph!.eventDays.at(-1)!.offsetDays + group.offsetDays : group.offsetDays), ...graph!.eventDays.map(day => day.offsetDays)])
      for (const step of steps) {
        if (isAsuStep(step)) expect(step.anchor?.kind, step.key).toBe("rule")
        else expect(groups.has(taskCalendarOffset(graph!, step.key)!), `${template.id} ${step.key}`).toBe(true)
      }
    }
  })

  it("creates an event from each preset", () => {
    const base = club()
    for (const template of presetWorkflowTemplates(base)) {
      const s: DemoState = { ...base, org: { ...base.org, workflowTemplates: [template] } }
      const event: Event = { id: `ev-${template.id}`, name: "Preset check", date: addDays(s.today, 120), type: "speaker", headcount: 40, venue: "campus", food: "none", funding: "none", speaker: false, goalId: null, playbookId: "seo-event" }
      const run = instantiateWorkflowTemplate(s, event, { templateId: template.id })
      expect(run.error, template.id).toBeUndefined()
      expect(run.nodes.length, template.id).toBeGreaterThan(0)
    }
  })

  it("follows the club's renamed preset teams and leaves a club with no teams without presets", () => {
    const s = club()
    expect(presetWorkflowTemplates({ ...s, org: { ...s.org, workflowTeams: [] } })).toEqual([])
    const finance = s.org.workflowPresetTeamIds!.finance!
    const social = presetWorkflowTemplates(s)[0].versions[0]
    expect(social.teamMap!.stepTeams.dining).toBe(finance)
  })
})
