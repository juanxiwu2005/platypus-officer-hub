import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { lazy, Suspense } from "react";
import { Navigate, Route, Routes, useParams } from "react-router-dom";
import { Layout } from "./components/Layout";
import { WelcomeGate } from "./onboarding/gate/WelcomeGate";
import { Redirect } from "./onboarding/gate/Redirect";
import { FOUNDER_START } from "./onboarding/target";
import { RouteLoading } from "./components/RouteLoading";
import Today from "./pages/Today";
// Keep Today and its interactions ready in the entry bundle. Other screens load on navigation.
const Events = lazy(() => import("./pages/Events"));
const Tasks = lazy(() => import("./pages/Tasks"));
const Team = lazy(() => import("./pages/Team"));
const Handoff = lazy(() => import("./pages/Handoff"));
const HandoverRolePage = lazy(() => import("./pages/handover/RolePage"));
const Playbook = lazy(() => import("./pages/Playbook"));
const Rules = lazy(() => import("./pages/Rules"));
const Settings = lazy(() => import("./pages/Settings"));
const Officer = lazy(() => import("./pages/Officer"));
// The walkthrough loads as one chunk when /welcome opens (ob-7): every screen comes from src/onboarding/screens.ts.
const walkthrough = (name) => lazy(() => import("./onboarding/screens").then(m => ({ default: m[name] })));
const OnboardingShell = walkthrough("OnboardingShell"), OnboardingDraftProvider = walkthrough("OnboardingDraftProvider");
const Name = walkthrough("Name"), Mission = walkthrough("Mission"), Start = walkthrough("Start"), Groups = walkthrough("Groups");
const OnboardingTeam = walkthrough("Team"), Invite = walkthrough("Invite"), Ready = walkthrough("Ready");
const Invitation = walkthrough("Invitation"), Reminders = walkthrough("Reminders"), BusyWeeks = walkthrough("BusyWeeks"), Done = walkthrough("Done");
const Welcome = walkthrough("Welcome"), StartWalkthrough = walkthrough("StartWalkthrough"), TestWalkthrough = walkthrough("TestWalkthrough");
function screen(children, label, fullPage = false) {
    return _jsx(Suspense, { fallback: _jsx(RouteLoading, { label: label, fullPage: fullPage }), children: children });
}
/** /handoff/:roleId: one role's five-step handover page. A new role id starts a fresh page (no state carried over). */
function HandoverRole() {
    const { roleId = "" } = useParams();
    return _jsx(HandoverRolePage, { roleId: roleId }, roleId);
}
export default function App() {
    return (_jsxs(Routes, { children: [_jsxs(Route, { path: "welcome", element: screen(_jsx(OnboardingDraftProvider, { children: _jsx(OnboardingShell, {}) }), "Opening setup…", true), children: [_jsx(Route, { index: true, element: _jsx(Welcome, {}) }), _jsx(Route, { path: "start", element: _jsx(StartWalkthrough, {}) }), _jsx(Route, { path: "test/president", element: _jsx(TestWalkthrough, { to: FOUNDER_START }) }), _jsx(Route, { path: "test/invite", element: _jsx(TestWalkthrough, { to: "/welcome/member/invitation" }) }), _jsx(Route, { path: "founder/name", element: _jsx(Name, {}) }), _jsx(Route, { path: "founder/mission", element: _jsx(Mission, {}) }), _jsx(Route, { path: "founder/start", element: _jsx(Start, {}) }), _jsx(Route, { path: "founder/groups", element: _jsx(Groups, {}) }), _jsx(Route, { path: "founder/team", element: _jsx(OnboardingTeam, {}) }), _jsx(Route, { path: "founder/invite", element: _jsx(Invite, {}) }), _jsx(Route, { path: "founder/ready", element: _jsx(Ready, {}) }), _jsx(Route, { path: "member/invitation", element: _jsx(Invitation, {}) }), _jsx(Route, { path: "member/reminders", element: _jsx(Reminders, {}) }), _jsx(Route, { path: "member/busy-weeks", element: _jsx(BusyWeeks, {}) }), _jsx(Route, { path: "member/done", element: _jsx(Done, {}) }), _jsx(Route, { path: "setup", element: _jsx(Redirect, { to: FOUNDER_START, outside: true }) }), _jsx(Route, { path: "classic", element: _jsx(Redirect, { to: FOUNDER_START, outside: true }) }), _jsx(Route, { path: "classic-join", element: _jsx(Redirect, { to: "/welcome/member/invitation", keepQuery: true, outside: true }) }), _jsx(Route, { path: "founder/constitution", element: _jsx(Redirect, { to: "/welcome/founder/start" }) }), _jsx(Route, { path: "founder/goals", element: _jsx(Redirect, { to: "/welcome/founder/groups" }) }), _jsx(Route, { path: "founder/first-event", element: _jsx(Redirect, { to: FOUNDER_START }) }), _jsx(Route, { path: "founder/reminders", element: _jsx(Redirect, { to: "/welcome/founder/team" }) }), _jsx(Route, { path: "founder/confirm", element: _jsx(Redirect, { to: "/welcome/founder/team" }) }), _jsx(Route, { path: "member/you", element: _jsx(Redirect, { to: "/welcome/member/invitation", keepQuery: true }) }), _jsx(Route, { path: "member/about", element: _jsx(Redirect, { to: "/welcome/member/done" }) }), _jsx(Route, { path: "*", element: _jsx(Redirect, { to: "/welcome" }) })] }), _jsx(Route, { path: "start", element: _jsx(Navigate, { to: "/welcome/start", replace: true }) }), _jsx(Route, { path: "setup", element: _jsx(Navigate, { to: "/welcome/setup", replace: true }) }), _jsx(Route, { path: "officer", element: screen(_jsx(Officer, {}), "Opening your task…", true) }), _jsx(Route, { path: "join", element: _jsx(Redirect, { to: "/welcome/member/invitation", keepQuery: true, outside: true }) }), _jsxs(Route, { element: _jsx(Layout, {}), children: [_jsx(Route, { index: true, element: _jsx(WelcomeGate, { children: _jsx(Today, {}) }) }), _jsx(Route, { path: "events", element: screen(_jsx(Events, {}), "Loading events…") }), _jsx(Route, { path: "tasks", element: screen(_jsx(Tasks, {}), "Loading tasks…") }), _jsx(Route, { path: "team", element: screen(_jsx(Team, {}), "Loading your team…") }), _jsx(Route, { path: "matching", element: _jsx(Navigate, { to: "/settings", replace: true }) }), _jsx(Route, { path: "funding", element: _jsx(Navigate, { to: "/events", replace: true }) }), _jsx(Route, { path: "playbook", element: screen(_jsx(Playbook, {}), "Loading Playbook…") }), _jsx(Route, { path: "handoff", element: screen(_jsx(Handoff, {}), "Loading handoff…") }), _jsx(Route, { path: "handoff/:roleId", element: screen(_jsx(HandoverRole, {}), "Loading handover…") }), _jsx(Route, { path: "partners/*", element: _jsx(Navigate, { to: "/", replace: true }) }), _jsx(Route, { path: "help/*", element: _jsx(Navigate, { to: "/", replace: true }) }), _jsx(Route, { path: "rules", element: screen(_jsx(Rules, {}), "Loading rules…") }), _jsx(Route, { path: "settings", element: screen(_jsx(Settings, {}), "Loading settings…") }), _jsx(Route, { path: "*", element: _jsx(Navigate, { to: "/", replace: true }) })] })] }));
}
