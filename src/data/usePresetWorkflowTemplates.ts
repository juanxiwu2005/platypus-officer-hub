import { useEffect, useSyncExternalStore } from "react"
import { loadPresetWorkflowTemplates, presetWorkflowTemplatesLoaded, subscribePresetWorkflowTemplates } from "./workflowTemplates"

/** Loads the "(ASU detailed)" preset workflows on screens that list or run workflows, and re-renders once they arrive. */
export function usePresetWorkflowTemplates(): boolean {
  const loaded = useSyncExternalStore(subscribePresetWorkflowTemplates, presetWorkflowTemplatesLoaded, presetWorkflowTemplatesLoaded)
  useEffect(() => { if (!loaded) void loadPresetWorkflowTemplates() }, [loaded])
  return loaded
}
