import type { ReactNode } from "react"
import { Link, useLocation } from "react-router-dom"
import { PAGES, PLAN_PAGES, PLAYBOOK_PAGES } from "../routes"
import { useStore } from "../data/store"
import { myHandoverActions } from "../lib/handoverSteps"

/** The two-page items whose halves share one switch at the left of both page heads (two links, not a new page). */
const SWITCHES = [["Plan", PLAN_PAGES], ["Playbook", PLAYBOOK_PAGES]] as const

/** Page header (v1.1): the page name only, plus optional actions on the right. The page's question is the nav tooltip. */
export function PageHead({ path, title, actions }: { path: string; title?: string; actions?: ReactNode }) {
  const page = PAGES.find(p => p.path === path)
  const halves = SWITCHES.find(([, pages]) => pages.some(p => p.path === path))
  return (
    <div className="page-head">
      <div className="page-title">
        <h1>{title ?? page?.title ?? page?.label}</h1>
        {halves && <HalfSwitch name={halves[0]} pages={halves[1]} current={path} />}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  )
}

/**
 * FB-8: Events and Tasks are the two halves of Plan. HANDOFF_PLACEMENT_CONTRACT.md §3: Experience and Handoff are the two halves of
 * Playbook, with the same look; its Handoff link carries the number of handover steps that are the viewer's to do now. Not on a
 * page under a half (a role's own page, /handoff/<roleId>, which keeps its "All handovers" link instead).
 */
function HalfSwitch({ name, pages, current }: { name: (typeof SWITCHES)[number][0]; pages: readonly { path: string; label: string }[]; current: string }) {
  const { state } = useStore()
  const { pathname } = useLocation()
  const mine = name === "Playbook" ? myHandoverActions(state).length : 0
  if (pathname.startsWith(`${current}/`)) return null
  return <nav className={name === "Plan" ? "plan-switch" : "plan-switch playbook-switch"} aria-label={name} data-testid={`${name.toLowerCase()}-switch`}>
    {pages.map((p, i) => {
      // The name spells the count out ("Handoff, 2 for you"); the visible "Handoff · 2" starts with the same word (WCAG 2.5.3).
      const count = i > 0 && mine > 0
      return <Link key={p.path} to={p.path} aria-current={p.path === current ? "page" : undefined} aria-label={count ? `${p.label}, ${mine} for you` : undefined}>
        {count ? `${p.label} · ${mine}` : p.label}
      </Link>
    })}
  </nav>
}
