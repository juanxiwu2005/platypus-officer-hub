import { lazy, Suspense, type ComponentType, type ReactNode } from "react"
import { Navigate, Route, Routes, useParams } from "react-router-dom"
import { Layout } from "./components/Layout"
import { WelcomeGate } from "./onboarding/gate/WelcomeGate"
import { Redirect } from "./onboarding/gate/Redirect"
import { FOUNDER_START } from "./onboarding/target"
import { RouteLoading } from "./components/RouteLoading"
import Today from "./pages/Today"

// Keep Today and its interactions ready in the entry bundle. Other screens load on navigation.
const Events = lazy(() => import("./pages/Events"))
const Tasks = lazy(() => import("./pages/Tasks"))
const Team = lazy(() => import("./pages/Team"))
const Handoff = lazy(() => import("./pages/Handoff"))
const HandoverRolePage = lazy(() => import("./pages/handover/RolePage"))
const Playbook = lazy(() => import("./pages/Playbook"))
const Rules = lazy(() => import("./pages/Rules"))
const Settings = lazy(() => import("./pages/Settings"))
const Officer = lazy(() => import("./pages/Officer"))
// The walkthrough loads as one chunk when /welcome opens (ob-7): every screen comes from src/onboarding/screens.ts.
const walkthrough = <K extends keyof typeof import("./onboarding/screens")>(name: K) =>
  lazy(() => import("./onboarding/screens").then(m => ({ default: m[name] as ComponentType<Record<string, unknown>> })))
const OnboardingShell = walkthrough("OnboardingShell"), OnboardingDraftProvider = walkthrough("OnboardingDraftProvider")
const Name = walkthrough("Name"), Mission = walkthrough("Mission"), Start = walkthrough("Start"), Groups = walkthrough("Groups")
const OnboardingTeam = walkthrough("Team"), FounderAvailability = walkthrough("FounderAvailability"), FounderReminders = walkthrough("FounderReminders"), Invite = walkthrough("Invite"), Ready = walkthrough("Ready")
const Invitation = walkthrough("Invitation"), Reminders = walkthrough("Reminders"), MemberAvailability = walkthrough("MemberAvailability"), Done = walkthrough("Done")
const Welcome = walkthrough("Welcome"), StartWalkthrough = walkthrough("StartWalkthrough"), TestWalkthrough = walkthrough("TestWalkthrough")

function screen(children: ReactNode, label: string, fullPage = false) {
  return <Suspense fallback={<RouteLoading label={label} fullPage={fullPage} />}>{children}</Suspense>
}

/** /handoff/:roleId: one role's five-step handover page. A new role id starts a fresh page (no state carried over). */
function HandoverRole() {
  const { roleId = "" } = useParams()
  return <HandoverRolePage key={roleId} roleId={roleId} />
}

export default function App() {
  return (
    <Routes>
      <Route path="welcome" element={screen(<OnboardingDraftProvider><OnboardingShell /></OnboardingDraftProvider>, "Opening setup…", true)}>
        <Route index element={<Welcome />} /><Route path="start" element={<StartWalkthrough />} /><Route path="test/president" element={<TestWalkthrough to={FOUNDER_START} />} /><Route path="test/invite" element={<TestWalkthrough to="/welcome/member/invitation" />} />
        {/* ob-7 (2026-12-02): name, mission, start, work groups, who does what (creates the club), availability and reminders (required, 2026-12-12), invite, ready. */}
        <Route path="founder/name" element={<Name />} /><Route path="founder/mission" element={<Mission />} /><Route path="founder/start" element={<Start />} /><Route path="founder/groups" element={<Groups />} />
        <Route path="founder/team" element={<OnboardingTeam />} /><Route path="founder/availability" element={<FounderAvailability />} /><Route path="founder/reminders" element={<FounderReminders />} /><Route path="founder/invite" element={<Invite />} /><Route path="founder/ready" element={<Ready />} />
        <Route path="member/invitation" element={<Invitation />} /><Route path="member/reminders" element={<Reminders />} /><Route path="member/availability" element={<MemberAvailability />} /><Route path="member/done" element={<Done />} />
        {/* ob-6 (S6, 2026-11-23): old addresses go to the screen that now does their job. Setup doors that are not the study link record nothing,
            and neither do invitation links (classic-join here, /join below). Setup no longer opens the member screens (2026-12-12).
            Constitution, Goals and Confirm fold into Team (the old Reminders screen's address is a step again since 2026-12-12); First event is on the first screen; You is on Invitation;
            About you led to Done. The classic setup and join pages, the legacy-draft importer and the "Coming soon" page are gone. */}
        <Route path="setup" element={<Redirect to={FOUNDER_START} outside />} /><Route path="classic" element={<Redirect to={FOUNDER_START} outside />} /><Route path="classic-join" element={<Redirect to="/welcome/member/invitation" keepQuery outside />} />
        <Route path="founder/constitution" element={<Redirect to="/welcome/founder/start" />} /><Route path="founder/goals" element={<Redirect to="/welcome/founder/groups" />} /><Route path="founder/first-event" element={<Redirect to={FOUNDER_START} />} /><Route path="founder/confirm" element={<Redirect to="/welcome/founder/team" />} />
        <Route path="member/you" element={<Redirect to="/welcome/member/invitation" keepQuery />} /><Route path="member/about" element={<Redirect to="/welcome/member/done" />} />
        {/* Settings redesign (DECISIONS.md §9b, 2026-12-05): the member preview no longer asks for busy weeks. */}
        <Route path="member/busy-weeks" element={<Redirect to="/welcome/member/done" />} />
        <Route path="*" element={<Redirect to="/welcome" />} />
      </Route>
      {/* The short study link (Phase 3): /#/start does exactly what /welcome/start does: one recorded attempt, then the founder name screen.
          Each hop replaces the history entry, so a reload on that screen or the browser's Back never starts a second attempt. */}
      <Route path="start" element={<Navigate to="/welcome/start" replace />} />
      <Route path="setup" element={<Navigate to="/welcome/setup" replace />} />
      <Route path="officer" element={screen(<Officer />, "Opening your task…", true)} />
      {/* Local officer preview links and existing /join?invite=… addresses open the member walkthrough; the query is kept.
          Like the classic Join page they record nothing: they never write into, or complete, an attempt still open in this tab. */}
      <Route path="join" element={<Redirect to="/welcome/member/invitation" keepQuery outside />} />
      <Route element={<Layout />}>
        <Route index element={<WelcomeGate><Today /></WelcomeGate>} />
        <Route path="events" element={screen(<Events />, "Loading events…")} />
        <Route path="tasks" element={screen(<Tasks />, "Loading tasks…")} />
        <Route path="team" element={screen(<Team />, "Loading your team…")} />
        <Route path="matching" element={<Navigate to="/settings" replace />} />
        <Route path="funding" element={<Navigate to="/events" replace />} />
        <Route path="playbook" element={screen(<Playbook />, "Loading Playbook…")} />
        <Route path="handoff" element={screen(<Handoff />, "Loading handoff…")} />
        {/* The five-step handover (2026-11-29): one role's page. Playbook stays the current navigation item (routes.ts `also`). */}
        <Route path="handoff/:roleId" element={screen(<HandoverRole />, "Loading handover…")} />
        {/* Partners is temporarily archived; old bookmarks return to the main workspace. */}
        <Route path="partners/*" element={<Navigate to="/" replace />} />
        {/* Help is archived (S5, 2026-11-23, src/archive/help); old bookmarks return to the main workspace too. */}
        <Route path="help/*" element={<Navigate to="/" replace />} />
        <Route path="rules" element={screen(<Rules />, "Loading rules…")} />
        <Route path="settings" element={screen(<Settings />, "Loading settings…")} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}
