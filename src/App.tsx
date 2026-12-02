import { lazy, Suspense, type ReactNode } from "react"
import { Navigate, Route, Routes, useParams } from "react-router-dom"
import { Layout } from "./components/Layout"
import { OnboardingShell } from "./onboarding/shell/OnboardingShell"
import { OnboardingDraftProvider } from "./onboarding/draft"
import { Welcome } from "./onboarding/gate/Welcome"
import { WelcomeGate } from "./onboarding/gate/WelcomeGate"
import { StartWalkthrough } from "./onboarding/gate/StartWalkthrough"
import { TestWalkthrough } from "./onboarding/gate/TestWalkthrough"
import { Redirect } from "./onboarding/gate/Redirect"
import { FOUNDER_START } from "./onboarding/target"
import { RouteLoading } from "./components/RouteLoading"
import Today from "./pages/Today"

// Keep Today and its interactions ready in the entry bundle. Other screens load on navigation.
// The walkthrough's step screens load on demand, so they stay out of the entry bundle (the welcome gate and shell stay eager).
const Name = lazy(() => import("./onboarding/founder/Name").then(m => ({ default: m.Name })))
const OnboardingTeam = lazy(() => import("./onboarding/founder/Team").then(m => ({ default: m.Team })))
const Invite = lazy(() => import("./onboarding/founder/Invite").then(m => ({ default: m.Invite })))
const Invitation = lazy(() => import("./onboarding/member/Invitation").then(m => ({ default: m.Invitation })))
const Reminders = lazy(() => import("./onboarding/member/Reminders").then(m => ({ default: m.Reminders })))
const BusyWeeks = lazy(() => import("./onboarding/member/BusyWeeks").then(m => ({ default: m.BusyWeeks })))
const Done = lazy(() => import("./onboarding/member/Done").then(m => ({ default: m.Done })))
const Events = lazy(() => import("./pages/Events"))
const Tasks = lazy(() => import("./pages/Tasks"))
const Team = lazy(() => import("./pages/Team"))
const Handoff = lazy(() => import("./pages/Handoff"))
const HandoverRolePage = lazy(() => import("./pages/handover/RolePage"))
const Playbook = lazy(() => import("./pages/Playbook"))
const Rules = lazy(() => import("./pages/Rules"))
const Settings = lazy(() => import("./pages/Settings"))
const Officer = lazy(() => import("./pages/Officer"))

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
      <Route path="welcome" element={<OnboardingDraftProvider><OnboardingShell /></OnboardingDraftProvider>}>
        <Route index element={<Welcome />} /><Route path="start" element={<StartWalkthrough />} /><Route path="test/president" element={<TestWalkthrough to={FOUNDER_START} />} /><Route path="test/invite" element={<TestWalkthrough to="/welcome/member/invitation" />} />
        <Route path="founder/name" element={screen(<Name />, "Loading…", true)} /><Route path="founder/team" element={screen(<OnboardingTeam />, "Loading…", true)} /><Route path="founder/invite" element={screen(<Invite />, "Loading…", true)} />
        <Route path="member/invitation" element={screen(<Invitation />, "Loading…", true)} /><Route path="member/reminders" element={screen(<Reminders />, "Loading…", true)} /><Route path="member/busy-weeks" element={screen(<BusyWeeks />, "Loading…", true)} /><Route path="member/done" element={screen(<Done />, "Loading…", true)} />
        {/* ob-6 (S6, 2026-11-23): old addresses go to the screen that now does their job. Setup doors that are not the study link record nothing,
            and neither do invitation links (classic-join here, /join below): only "See what your officers will see" on Invite records the member screens.
            Constitution, Goals, the old Reminders screen and Confirm fold into Team; First event is on the first screen; You is on Invitation;
            About you led to Done. The classic setup and join pages, the legacy-draft importer and the "Coming soon" page are gone. */}
        <Route path="setup" element={<Redirect to={FOUNDER_START} outside />} /><Route path="classic" element={<Redirect to={FOUNDER_START} outside />} /><Route path="classic-join" element={<Redirect to="/welcome/member/invitation" keepQuery outside />} />
        <Route path="founder/constitution" element={<Redirect to="/welcome/founder/team" />} /><Route path="founder/goals" element={<Redirect to="/welcome/founder/team" />} /><Route path="founder/first-event" element={<Redirect to={FOUNDER_START} />} /><Route path="founder/reminders" element={<Redirect to="/welcome/founder/team" />} /><Route path="founder/confirm" element={<Redirect to="/welcome/founder/team" />} />
        <Route path="member/you" element={<Redirect to="/welcome/member/invitation" keepQuery />} /><Route path="member/about" element={<Redirect to="/welcome/member/done" />} />
        <Route path="*" element={<Redirect to="/welcome" />} />
      </Route>
      {/* The short study link (Phase 3): /#/start does exactly what /welcome/start does: one recorded attempt, then the founder name screen.
          Each hop replaces the history entry, so a reload on that screen or the browser's Back never starts a second attempt. */}
      <Route path="start" element={<Navigate to="/welcome/start" replace />} />
      <Route path="setup" element={<Navigate to="/welcome/setup" replace />} />
      <Route path="officer" element={screen(<Officer />, "Opening your task…", true)} />
      {/* Invitation links (Settings → Copy invite link / Try officer setup and Invite share /join?invite=…) open the member walkthrough; the query is kept.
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
