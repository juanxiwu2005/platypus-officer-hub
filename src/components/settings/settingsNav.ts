import { createContext, useContext } from "react"
import type { SettingsTabId } from "../../data/capabilities"

/*
 * Settings tabs, cut by concern (Settings overhaul ⑥B), in three groups (Settings redesign, DECISIONS.md §2): "Your club", "How work
 * runs" and "Just you", like the prototype's NAV. Playbook stays (§11.11). The former "Onboarding & handover" tab is now the New officers
 * view of People & teams (§2d, §8): its old link, `?tab=onboarding`, opens that view. Other ids never change, so old `?tab=` links keep
 * working; only the labels were renamed on 2026-12-05.
 * `lead: true` marks a tab only those who may edit workflows see; every other tab is shown to every current officer, read-only when
 * they cannot change it. Start here, the first tab, is where Settings opens.
 */
export type SettingsTab = SettingsTabId
export type SettingsGroup = "Your club" | "How work runs" | "Just you"
export const SETTINGS_GROUPS: readonly SettingsGroup[] = ["Your club", "How work runs", "Just you"]
export const SETTINGS_TAB_LIST: readonly { id: SettingsTab; label: string; lead: boolean; group: SettingsGroup }[] = [
  { id: "start", label: "Start here", lead: false, group: "Your club" },
  { id: "club", label: "Club profile", lead: false, group: "Your club" },
  { id: "people", label: "People & teams", lead: false, group: "Your club" },
  { id: "permissions", label: "Permissions", lead: false, group: "Your club" },
  { id: "workflow", label: "Event workflows", lead: true, group: "How work runs" },
  { id: "reminders", label: "Reminders", lead: false, group: "How work runs" },
  { id: "playbook", label: "Playbook", lead: false, group: "How work runs" },
  { id: "me", label: "My preferences", lead: false, group: "Just you" },
]
export const SETTINGS_TABS: readonly SettingsTab[] = SETTINGS_TAB_LIST.map(t => t.id)
export const isSettingsTab = (value: unknown): value is SettingsTab => typeof value === "string" && (SETTINGS_TABS as readonly string[]).includes(value)

/** Tabs that no longer exist open the tab that now holds their content. */
const OLD_TABS: Record<string, SettingsTab> = { roles: "people", admin: "playbook", links: "club", onboarding: "people" }
/** The tab a `?tab=` link opens, or null. `?reminders=1` (the reminder centre's "Choose how reminders go out") opens Reminders. */
export function linkedSettingsTab(value: unknown, reminders = false): SettingsTab | null {
  if (typeof value === "string" && OLD_TABS[value]) return OLD_TABS[value]
  if (isSettingsTab(value)) return value
  return reminders ? "reminders" : null
}

/** The People & teams view a link opens: `?view=officers`, or the old `?tab=onboarding`, opens New officers; anything else the Chart. */
export function linkedPeopleView(tab: unknown, view: unknown): "chart" | "list" | "officers" {
  if (tab === "onboarding" || view === "officers") return "officers"
  return view === "list" ? "list" : "chart"
}

/** Settings provides this so a section can open another one (People & teams ↔ Event workflows, Start here → any tab). */
export const SettingsNavContext = createContext<((tab: SettingsTab) => void) | null>(null)

/** Opens another Settings section. Outside Settings it falls back to the deep link `#/settings?tab=…`. */
export function useSettingsNav(): (tab: SettingsTab) => void {
  const go = useContext(SettingsNavContext)
  return go ?? (tab => { window.location.hash = `#/settings?tab=${tab}` })
}
