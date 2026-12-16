import { lazy, Suspense, useState } from "react"
import { Icons } from "../icons"
import { TOUR_SEEN_KEY } from "./tourKeys"

// The tour, its slides and its illustrations load as their own chunk, only when the tour is wanted: the entry bundle that every
// page needs is near its budget (e2e/bundle-performance.spec.ts). The side navigation is on every page, so the tour lives here.
const FeatureTour = lazy(() => import("./FeatureTour"))

/**
 * "Take the tour" at the bottom of the side navigation, which opens the feature tour from its first slide. It also loads the tour
 * for a first visit or a link with `?tour=1` (before or after the `#`), where FeatureTour then decides and opens. The tour is
 * portalled to <body>, so where it is mounted does not matter; once loaded, each press opens it again. The whole
 * address is read (HashRouter keeps the route's query after the `#`); SideNav re-renders this on every route change.
 */
export function TourButton() {
  const [presses, setPresses] = useState(0)
  // Could it open by itself on a first visit? FeatureTour decides for certain (shouldAutoOpenTour); this only decides whether to load it.
  const [firstVisit] = useState(() => {
    if (navigator.webdriver || (import.meta as unknown as { env?: { MODE?: string } }).env?.MODE === "test") return false
    try { return localStorage.getItem(TOUR_SEEN_KEY) !== "1" } catch { return true }
  })
  return <>
    <button type="button" className="nav-tour" data-testid="tour-replay"
      onClick={() => setPresses(n => n + 1)}>
      {Icons.help}<span>Take the tour</span>
    </button>
    {(presses || firstVisit || /[?&]tour=1(?:[&#]|$)/.test(window.location.href)) &&
      <Suspense fallback={null}><FeatureTour presses={presses} /></Suspense>}
  </>
}
