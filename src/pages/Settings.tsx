import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react"
import { useSearchParams } from "react-router-dom"
import { useStore } from "../data/store"
import { can } from "../data/capabilities"
import { PageHead } from "../components/Page"
import { SETTINGS_GROUPS, SETTINGS_TAB_LIST, SettingsNavContext, linkedPeopleView, linkedSettingsTab, useSettingsNav, type SettingsGroup, type SettingsTab } from "../components/settings/settingsNav"
import type { PeopleView } from "../components/settings/RolesTeams"
import { SettingsSection } from "../components/settings/SettingsSection"
import { useManagedBy } from "../components/settings/ManagedBy"
import StartHere from "../components/settings/StartHere"
import { SettingsSaves } from "../components/settings/useSectionSave"
import "../styles/st-01-settings.css"

/*
 * Settings (Settings overhaul ⑥B, docs/feedback-fix/SETTINGS_OVERHAUL_PLAN.md, "Tabs"; grouped by the Settings redesign, DECISIONS.md §2):
 * the shell only. The section list comes from SETTINGS_TAB_LIST, in its three groups (Event workflows only for those who may change it);
 * every other tab shows to every officer, read-only where they cannot change it. Start here opens first. The open tab lives in `?tab=` (replaced on each change, so Back leaves Settings and a reload stays put); old
 * ids open the tab that now holds their content (`?tab=onboarding` opens People & teams › New officers). People & teams keeps its view in `?view=`. Each tab is its own component and, apart from the first, its own chunk, loaded
 * when opened. Leaving a tab unmounts it, which saves anything still waiting to be saved (useSectionSave).
 */
const ClubSettings = lazy(() => import("../components/settings/ClubSettings"))
const ReminderSettings = lazy(() => import("../components/settings/ReminderSettings"))
const PeopleSettings = lazy(() => import("../components/settings/PeopleSettings"))
const PermissionsSettings = lazy(() => import("../components/settings/PermissionsSettings"))
const MySettings = lazy(() => import("../components/settings/MySettings"))
const PlaybookSettings = lazy(() => import("../components/settings/PlaybookSettings"))
const WorkflowLibrary = lazy(() => import("../components/workflowLibrary/WorkflowLibrary"))

const Loading = ({ text = "Loading…" }: { text?: string }) => <p className="st-loading">{text}</p>

export default function Settings() {
  const { state, registerSettingsSave } = useStore()
  const [saves] = useState(() => new Set<() => boolean>())
  const tabs = SETTINGS_TAB_LIST.filter(t => !t.lead || can(state, "workflow.edit"))
  const [params, setParams] = useSearchParams()
  const linked = linkedSettingsTab(params.get("tab"), params.has("reminders"))
  const active: SettingsTab = linked && tabs.some(t => t.id === linked) ? linked : tabs[0].id
  // The old Onboarding tab's address opens People & teams › New officers, and the address is rewritten to say so (DECISIONS §8).
  const legacyOnboarding = params.get("tab") === "onboarding"
  useEffect(() => {
    if (legacyOnboarding) setParams(current => { const copy = new URLSearchParams(current); copy.set("tab", "people"); copy.set("view", "officers"); return copy }, { replace: true })
  }, [legacyOnboarding, setParams])
  const flush = useCallback(() => {
    let saved = true
    for (const save of saves) if (!save()) saved = false
    return saved
  }, [saves])
  useEffect(() => registerSettingsSave(flush), [registerSettingsSave, flush])
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (flush()) return
      event.preventDefault()
      event.returnValue = true
    }
    // The shell's in-app links use the same guard as the Settings buttons. Modified clicks can still open a separate tab.
    const followLink = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null
      if (!link || link.target || link.hasAttribute("download")) return
      const url = new URL(link.href)
      if (url.origin === window.location.origin && url.hash.startsWith("#/") && url.href !== window.location.href && !flush()) event.preventDefault()
    }
    window.addEventListener("beforeunload", beforeUnload)
    document.addEventListener("click", followLink, true)
    return () => {
      window.removeEventListener("beforeunload", beforeUnload)
      document.removeEventListener("click", followLink, true)
    }
  }, [flush])
  const go = useCallback((next: SettingsTab) => {
    if (!flush()) return
    setParams(current => { const copy = new URLSearchParams(current); copy.set("tab", next); copy.delete("reminders"); copy.delete("view"); return copy }, { replace: true })
  }, [flush, setParams])
  const peopleView = linkedPeopleView(params.get("tab"), params.get("view"))
  const showPeopleView = useCallback((view: PeopleView) => {
    setParams(current => { const copy = new URLSearchParams(current); copy.set("tab", "people"); if (view === "chart") copy.delete("view"); else copy.set("view", view); return copy }, { replace: true })
  }, [setParams])
  return <SettingsNavContext.Provider value={go}>
    <PageHead path="/settings" />
    <div className="settings">
      <SettingsNav tabs={tabs} active={active} onChoose={go} />
      <div className="settings-body"><SettingsSaves.Provider value={saves}><Suspense fallback={<Loading />}><TabBody tab={active} peopleView={peopleView} onPeopleView={showPeopleView} /></Suspense></SettingsSaves.Provider></div>
    </div>
  </SettingsNavContext.Provider>
}

function TabBody({ tab, peopleView, onPeopleView }: { tab: SettingsTab; peopleView: PeopleView; onPeopleView: (view: PeopleView) => void }) {
  switch (tab) {
    case "start": return <StartHere />
    case "club": return <ClubSettings />
    case "people": return <PeopleSettings view={peopleView} onView={onPeopleView} />
    case "reminders": return <ReminderSettings />
    case "permissions": return <PermissionsSettings />
    case "workflow": return <WorkflowTab />
    case "playbook": return <PlaybookSettings />
    case "me": return <MySettings />
  }
}

function WorkflowTab() {
  const readOnly = useManagedBy("workflow.edit")
  return <SettingsSection title="Event workflows" readOnly={readOnly} testId="workflow-tab">
    <Suspense fallback={<Loading text="Loading workflows…" />}><WorkflowLibrary /></Suspense>
    <TeamsNote />
  </SettingsSection>
}

/** Workflows use the club's teams for "Done by"; teams are edited in People & teams (DECISIONS §4), so this tab only points there. */
function TeamsNote() {
  const go = useSettingsNav()
  return <p className="small muted" data-testid="workflow-teams-note">Teams are edited in People &amp; teams. <button type="button" className="link" onClick={() => go("people")}>Edit teams</button></p>
}

/**
 * The section list: a column beside the content on a computer; on a phone (720px and narrower) one row that scrolls sideways,
 * keeps the open section in view and fades at an edge that has more sections beyond it. Plain buttons, so Tab reaches each one.
 */
function SettingsNav({ tabs, active, onChoose }: { tabs: readonly { id: SettingsTab; label: string; group: SettingsGroup }[]; active: SettingsTab; onChoose: (tab: SettingsTab) => void }) {
  const ref = useRef<HTMLElement>(null)
  const [edges, setEdges] = useState({ start: false, end: false })
  const measure = useCallback(() => {
    const nav = ref.current
    if (!nav) return
    const max = nav.scrollWidth - nav.clientWidth
    const next = { start: max > 1 && nav.scrollLeft > 1, end: max > 1 && nav.scrollLeft < max - 1 }
    setEdges(e => e.start === next.start && e.end === next.end ? e : next)
  }, [])
  useEffect(() => {
    const nav = ref.current, button = nav?.querySelector<HTMLElement>('[aria-current="page"]')
    if (nav && button && nav.scrollWidth > nav.clientWidth) {
      // Centre the open section in the row (as far as the row can scroll).
      const b = button.getBoundingClientRect(), n = nav.getBoundingClientRect()
      const left = nav.scrollLeft + (b.left - n.left) - (nav.clientWidth - b.width) / 2
      nav.scrollLeft = Math.max(0, Math.min(left, nav.scrollWidth - nav.clientWidth))
    }
    measure()
  }, [active, tabs.length, measure])
  useEffect(() => {
    window.addEventListener("resize", measure)
    return () => window.removeEventListener("resize", measure)
  }, [measure])
  // On a computer each group has its name above it; on a phone the groups run together in the one row and the names are hidden.
  return <nav ref={ref} className={`settings-nav${edges.start ? " fade-start" : ""}${edges.end ? " fade-end" : ""}`} aria-label="Settings sections" onScroll={measure}>
    {SETTINGS_GROUPS.map(group => {
      const inGroup = tabs.filter(t => t.group === group)
      if (!inGroup.length) return null
      const id = `settings-group-${group.toLowerCase().replace(/\W+/g, "-")}`
      return <div key={group} className="settings-nav-group" role="group" aria-labelledby={id}>
        <span className="settings-nav-head" id={id}>{group}</span>
        {inGroup.map(t => <button key={t.id} type="button" aria-current={active === t.id ? "page" : undefined} onClick={() => onChoose(t.id)}>{t.label}</button>)}
      </div>
    })}
  </nav>
}
