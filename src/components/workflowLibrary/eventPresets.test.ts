// @vitest-environment node
import { expect, it } from "vitest"
import { seedDemo } from "../../data/seed"
import { ensureWorkflowPresetTeams } from "../../data/workflowTeamDefaults"
import { getWorkflowTemplate, instantiateWorkflowTemplate, newWorkflowTemplate, publishWorkflowTemplate, workflowTemplatePublishError } from "../../data/workflowTemplates"
import { eventPresetDraft, eventPresets } from "./eventPresets"

it.each(eventPresets.map(preset => [preset.name, preset] as const))("creates a selectable %s draft that uses the chosen event leads", (_, preset) => {
  const initial = ensureWorkflowPresetTeams(seedDemo())
  const id = "preset-test"
  const draft = eventPresetDraft(initial, id, preset)!
  expect(draft).toBeTruthy()
  expect(getWorkflowTemplate(initial, id)).toBeUndefined()
  const staged = newWorkflowTemplate(initial, id, draft.name, draft)
  expect(getWorkflowTemplate(staged, id)?.versions).toEqual([])
  expect(workflowTemplatePublishError(staged, id)).toBeNull()
  const published = publishWorkflowTemplate(staged, id, draft)
  const teamLeads = Object.fromEntries(initial.org.workflowTeams!.map(team => [team.id, "jordan"]))
  const event = { ...initial.events[0], id: "new-event", customChecks: { "paid-registration": true }, teamLeads }
  const run = instantiateWorkflowTemplate(published, event, { templateId: id })
  expect(run.error).toBeUndefined()
  expect(run.nodes.length).toBeGreaterThan(8)
  expect(run.nodes.every(node => node.ownerId === "jordan")).toBe(true)
  expect(run.event.workflowRun?.snapshot.milestoneGraph?.eventDays).toHaveLength(preset.days)
})
