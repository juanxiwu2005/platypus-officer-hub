import { createContext, useContext } from "react"
import type { SettingsTabId } from "../../data/capabilities"

/*
 * Settings tabs, cut by concern (Settings overhaul ⑥B, docs/feedback-fix/SETTINGS_OVERHAUL_PLAN.md, "Tabs").
 * `lead: true` marks a tab only the president and VP see; every other tab is shown to every current officer, read-only when they cannot change it.
 */
export type SettingsTab = SettingsTabId
export const SETTINGS_TAB_LIST: readonly { id: SettingsTab; label: string; lead: boolean }[] = [
  { id: "club", label: "Club", lead: false },
  { id: "people", label: "People & roles", lead: false },
  { id: "reminders", label: "Reminders & deadlines", lead: false },
  { id: "permissions", label: "Permissions", lead: false },
  { id: "workflow", label: "Workflow", lead: true },
  { id: "onboarding", label: "Onboarding & handover", lead: false },
  { id: "playbook", label: "Playbook", lead: false },
  { id: "me", label: "My preferences", lead: false },
]
export const SETTINGS_TABS: readonly SettingsTab[] = SETTINGS_TAB_LIST.map(t => t.id)
export const isSettingsTab = (value: unknown): value is SettingsTab => typeof value === "string" && (SETTINGS_TABS as readonly string[]).includes(value)

/** Tabs that no longer exist open the tab that now holds their content. */
const OLD_TABS: Record<string, SettingsTab> = { roles: "people", admin: "playbook", links: "club" }
/** The tab a `?tab=` link opens, or null. `?reminders=1` (the reminder centre's "Choose how reminders go out") opens Reminders & deadlines. */
export function linkedSettingsTab(value: unknown, reminders = false): SettingsTab | null {
  if (typeof value === "string" && OLD_TABS[value]) return OLD_TABS[value]
  if (isSettingsTab(value)) return value
  return reminders ? "reminders" : null
}

/** Settings provides this so a section can open another one (People & roles ↔ Workflow). */
export const SettingsNavContext = createContext<((tab: SettingsTab) => void) | null>(null)

/** Opens another Settings section. Outside Settings it falls back to the deep link `#/settings?tab=…`. */
export function useSettingsNav(): (tab: SettingsTab) => void {
  const go = useContext(SettingsNavContext)
  return go ?? (tab => { window.location.hash = `#/settings?tab=${tab}` })
}
