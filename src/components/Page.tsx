import type { ReactNode } from "react"
import { Link, useLocation } from "react-router-dom"
import { PAGES, PLAN_PAGES, PLAYBOOK_PAGES } from "../routes"
import { useStore } from "../data/store"
import { myHandoverActions } from "../lib/handoverSteps"

/** Page header (v1.1): the page name only, plus optional actions on the right. The page's question is the nav tooltip. */
export function PageHead({ path, title, actions }: { path: string; title?: string; actions?: ReactNode }) {
  const page = PAGES.find(p => p.path === path)
  return (
    <div className="page-head">
      <div className="page-title">
        <h1>{title ?? page?.title ?? page?.label}</h1>
        {PLAN_PAGES.some(p => p.path === path) && <PlanSwitch current={path} />}
        {PLAYBOOK_PAGES.some(p => p.path === path) && <PlaybookSwitch current={path} />}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  )
}

/** FB-8: Events and Tasks are the two halves of Plan. The same switch (two links, not a new page) sits at the left of both page heads. */
function PlanSwitch({ current }: { current: string }) {
  return <nav className="plan-switch" aria-label="Plan" data-testid="plan-switch">
    {PLAN_PAGES.map(p => <Link key={p.path} to={p.path} aria-current={p.path === current ? "page" : undefined}>{p.label}</Link>)}
  </nav>
}

/**
 * Experience and Handoff are the two halves of Playbook (HANDOFF_PLACEMENT_CONTRACT.md §3), built like Plan's switch. The Handoff
 * link carries the number of handover steps that are the viewer's to do now. Not on a role's own page (/handoff/<roleId>), which
 * keeps its "All handovers" link instead.
 */
function PlaybookSwitch({ current }: { current: string }) {
  const { state } = useStore()
  const { pathname } = useLocation()
  if (pathname !== current) return null
  const mine = myHandoverActions(state).length
  return <nav className="plan-switch playbook-switch" aria-label="Playbook" data-testid="playbook-switch">
    {PLAYBOOK_PAGES.map(p => <Link key={p.path} to={p.path} aria-current={p.path === current ? "page" : undefined}>
      {p.label}{p.path === "/handoff" && mine > 0 && <><span aria-hidden="true" data-testid="playbook-switch-count"> · {mine}</span><span className="sr-only">, {mine} for you</span></>}
    </Link>)}
  </nav>
}
