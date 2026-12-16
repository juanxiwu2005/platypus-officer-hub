import { expect, it } from "vitest"
import { seedDemo } from "../data/seed"
import { ensureWorkflowPresetTeams } from "../data/workflowTeamDefaults"
import { getWorkflowTemplates, presetWorkflowTemplatesLoaded, subscribePresetWorkflowTemplates } from "../data/workflowTemplates"
import { loadPresetWorkflowTemplates } from "../data/usePresetWorkflowTemplates"

// The "(ASU detailed)" presets are their own chunk so Today stays within its JavaScript budget (e2e/bundle-performance.spec.ts).
it("reads the ASU detailed presets in only after their chunk loads, and tells listeners when it does", async () => {
  const club = ensureWorkflowPresetTeams(seedDemo(undefined, "v2"))
  expect(presetWorkflowTemplatesLoaded()).toBe(false)
  expect(getWorkflowTemplates(club).map(template => template.versions.at(-1)?.name)).toEqual(["General event"])
  let told = 0
  const stop = subscribePresetWorkflowTemplates(() => { told += 1 })
  await loadPresetWorkflowTemplates()
  stop()
  expect(told).toBe(1)
  expect(presetWorkflowTemplatesLoaded()).toBe(true)
  expect(getWorkflowTemplates(club).map(template => template.id)).toEqual(["standard-event", "preset-social", "preset-showcase", "preset-competition", "preset-trip"])
  // Reading them in saves nothing on the club.
  expect(club.org.workflowTemplates ?? []).toEqual([])
})
