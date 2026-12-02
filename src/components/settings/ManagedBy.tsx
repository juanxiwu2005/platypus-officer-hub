import { useStore } from "../../data/store"
import { blockedReason, can, isOfficer, LEAD_FUNCTIONS, type Capability } from "../../data/capabilities"
import type { DemoState, RoleFunction } from "../../data/types"

/*
 * The read-only line for a Settings section the viewer cannot change (Settings overhaul ③B): who manages it, by name and role.
 * Returns null when the viewer may change it. Pass the result to SettingsSection's `readOnly`. The wave 2 role-views agent owns this file.
 */

/** Capabilities held by the seats themselves (president and VP, or the president alone), so the line can name the people in them. */
const SEATS: Partial<Record<Capability, readonly RoleFunction[]>> = {
  "club.edit": LEAD_FUNCTIONS, "roles.edit": LEAD_FUNCTIONS, "workflow.edit": LEAD_FUNCTIONS, "onboarding.edit": LEAD_FUNCTIONS,
  "events.editSteps": LEAD_FUNCTIONS, "reports.review": LEAD_FUNCTIONS, "invite": LEAD_FUNCTIONS,
  "roles.setFunction": ["president"], "playbook.settings": ["president"],
}
const list = (names: string[]) => names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`

/**
 * "Managed by Alex Rivera (President) and Taylor Brooks (Vice President)." for a seat-held capability whose seats are filled; otherwise
 * the capability's own reason (`blockedReason`). Someone who has handed over or not yet started keeps "Only current officers can …".
 */
export function managedByLine(s: DemoState, capability: Capability): string | null {
  if (can(s, capability)) return null
  const viewer = s.people.find(p => p.id === s.viewerId)
  const seats = SEATS[capability]
  if (!seats || (viewer && !isOfficer(viewer))) return blockedReason(s, capability)
  const names = seats.flatMap(fn => s.roles.filter(r => r.fn === fn).flatMap(r => {
    const holder = s.people.find(p => p.id === r.holderId && p.roleId === r.id && isOfficer(p))
    return holder ? [`${holder.name.trim()} (${r.displayName.trim()})`] : []
  }))
  return names.length ? `Managed by ${list(names)}.` : blockedReason(s, capability)
}

export function useManagedBy(capability: Capability): string | null {
  const { state } = useStore()
  return managedByLine(state, capability)
}
