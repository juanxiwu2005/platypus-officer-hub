import { useEffect, useId, useLayoutEffect, useRef, useState } from "react"
import { Link, NavLink, useLocation } from "react-router-dom"
import { Icons } from "../icons"
import { PAGES, isCurrent, planView, playbookView, type PageDef } from "../../routes"
import { useStore, useViewer } from "../../data/store"
import { pendingPlaybookReviewCount } from "../../data/playbook"
import { PlaybookReviewDot } from "../settings/PlaybookReviewDot"
import { myOpenWorkCount } from "../../data/myWork"
import { myHandoverActions, myIncomingRoleId, visibleHandoverRoleIds } from "../../lib/handoverSteps"
import { prefersReducedMotion } from "../../lib/motion"
import { TourButton } from "../tour/TourButton"

/**
 * Primary pages include Team. More only renders when it has active items; archived Partners and Help have no navigation entry.
 * Settings stays at the bottom. The same list is the phone's scrolling strip (DX-20).
 */
export function SideNav() {
  const { state } = useStore()
  const { person } = useViewer()
  const { pathname } = useLocation()
  // The same number as the open rows of Tasks > My tasks (src/data/myWork.ts), which the Plan item opens.
  const openTaskCount = myOpenWorkCount(state, person.id)
  // Plan opens Tasks and Playbook opens Experience, or the half of each last chosen in this tab (on the item itself, the half on
  // screen). Playbook counts the handover steps that are the viewer's to do now, the same number as its switch's Handoff link
  // (HANDOFF_PLACEMENT_CONTRACT.md §3). A next officer who sees only the role they take over has no board: /handoff sends them on
  // to their role page (src/pages/Handoff.tsx, the same rule), which has no switch. For them the item always opens Experience, and
  // their role page is not remembered as the Handoff half, so Playbook never loops back to the role page.
  const boardRedirects = !!myIncomingRoleId(state) && visibleHandoverRoleIds(state).length === 1
  useEffect(() => {
    planView.remember(pathname)
    if (!(boardRedirects && (pathname === "/handoff" || pathname.startsWith("/handoff/")))) playbookView.remember(pathname)
  }, [pathname, boardRedirects])
  const reviewCount = pendingPlaybookReviewCount(state)
  const handoverCount = myHandoverActions(state).length
  // The number gives a small pop each time it changes (not when the page first draws), DX-25.
  const lastCount = useRef(openTaskCount)
  const [pops, setPops] = useState(0)
  useLayoutEffect(() => {
    if (lastCount.current === openTaskCount) return
    lastCount.current = openTaskCount
    if (!prefersReducedMotion()) setPops(n => n + 1)
  }, [openTaskCount])
  const more = PAGES.filter(p => p.group === "more")
  const inMore = more.some(p => isCurrent(p, pathname))
  const [moreOpen, setMoreOpen] = useState(inMore)
  useEffect(() => { if (inMore) setMoreOpen(true) }, [inMore])
  const moreId = useId()
  const item = (p: PageDef) => {
    const current = isCurrent(p, pathname)
    const plan = p.path === "/events"
    const playbook = p.path === "/playbook"
    return <Link key={p.path} to={plan ? planView.to(pathname) : playbook ? (boardRedirects ? "/playbook" : playbookView.to(pathname)) : p.path} title={p.question} aria-current={current ? "page" : undefined} className={current ? "active" : undefined}>
      {Icons[p.icon]}<span>{p.label}</span>
      {plan && openTaskCount > 0 && <span key={pops} className={`count${pops ? " is-pop" : ""}`} data-testid="nav-open-tasks">{openTaskCount}<span className="sr-only"> open tasks</span></span>}
      {playbook && handoverCount > 0 && <span className="count" data-testid="nav-handover-steps">{handoverCount}<span className="sr-only"> handover step{handoverCount === 1 ? "" : "s"} for you</span></span>}
    </Link>
  }
  return (
    <nav className="sidenav" aria-label="Sections">
      {PAGES.filter(p => p.group === "main").map(item)}
      {!!more.length && <><button type="button" className="nav-more" aria-expanded={moreOpen} aria-controls={moreId} data-testid="nav-more" onClick={() => setMoreOpen(o => !o)}>
        {Icons.more}<span>More</span><span className="caret" aria-hidden="true" />
      </button>
      <div id={moreId} className="nav-more-items" hidden={!moreOpen}>{more.map(item)}</div></>}
      <div className="group">Reference</div>
      {PAGES.filter(p => p.group === "footer").map(p => (
        <NavLink key={p.path} to={p.path} title={p.question} aria-describedby={p.path === "/settings" && reviewCount ? "nav-playbook-review" : undefined}>
          {Icons[p.icon]}<span>{p.label}</span>
          {p.path === "/settings" && <PlaybookReviewDot count={reviewCount} testId="nav-playbook-review" />}
        </NavLink>
      ))}
      <TourButton />
    </nav>
  )
}
