import { useStore } from "../../data/store"
import { blockedReason, can, type Capability } from "../../data/capabilities"

/*
 * The read-only line for a Settings section the viewer cannot change (Settings overhaul ③B): who manages it, by name and role.
 * Returns null when the viewer may change it. Pass the result to SettingsSection's `readOnly`. The wave 2 role-views agent owns this file.
 */
export function useManagedBy(capability: Capability): string | null {
  const { state } = useStore()
  if (can(state, capability)) return null
  return blockedReason(state, capability)
}
