import { useEffect, useSyncExternalStore } from "react"
import { presetWorkflowTemplatesLoaded, subscribePresetWorkflowTemplates } from "./workflowTemplates"

let presetWorkflowLoad: Promise<void> | undefined
/** Starts loading the "(ASU detailed)" preset chunk once; it registers itself on load. A failed download can be tried again. */
export function loadPresetWorkflowTemplates(): Promise<void> {
  presetWorkflowLoad ??= import("./workflowPresetTemplates").then(() => undefined, () => { presetWorkflowLoad = undefined })
  return presetWorkflowLoad
}

/** Loads the "(ASU detailed)" preset workflows on screens that list or run workflows, and re-renders once they arrive. */
export function usePresetWorkflowTemplates(): boolean {
  const loaded = useSyncExternalStore(subscribePresetWorkflowTemplates, presetWorkflowTemplatesLoaded, presetWorkflowTemplatesLoaded)
  useEffect(() => { if (!loaded) void loadPresetWorkflowTemplates() }, [loaded])
  return loaded
}
