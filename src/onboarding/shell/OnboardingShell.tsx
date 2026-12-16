import { Link, Outlet, useLocation, useNavigate } from "react-router-dom"
import { useServerSession } from "../../server/session"
import { onboardingCopy } from "../copy"
import { FLOWS, stepAt } from "../engine/flows"
import { endWalkthrough, recordEvent } from "../record"
import { useOnboardingDraft } from "../draft"
import { ProgressChain } from "./ProgressChain"
import { useResumeReading } from "../founder/constitution/useReading"

/** The focus layout for the walkthrough: no navigation, no Ask panel, no View as. The progress chain follows the route. */
export function OnboardingShell() {
  const server = useServerSession()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const { draft, clear } = useOnboardingDraft()
  useResumeReading(pathname === "/welcome/setup" || pathname === "/welcome/classic" || pathname === "/welcome/classic-join")   // doors that are not the study link only forward (gate/Redirect.tsx)
  const at = stepAt(pathname)
  const exit = () => { if (at) recordEvent(FLOWS[at.flow][at.index].id, "exit"); endWalkthrough("exited"); clear(); navigate("/") }
  const onWelcome = /^\/welcome\/?$/.test(pathname)
  return <div className="ob-shell">
    <header className="ob-header">
      <Link to="/" className="ob-brand">Platypus</Link>
      {at && <ProgressChain steps={FLOWS[at.flow]} index={at.index} skipped={draft.skipped} />}
      {server ? server.menu : !onWelcome && <button type="button" className="btn small" onClick={exit}>{onboardingCopy.exit}</button>}
    </header>
    <main className="ob-main"><Outlet /></main>
  </div>
}
