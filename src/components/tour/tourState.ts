/**
 * The feature tour's small amount of state: whether this browser has seen it, whether a link asks for it, and the event
 * that opens it from anywhere (the "Take the tour" button). Kept free of React so tests and other modules can use it.
 */

/** localStorage key: "1" once the tour was closed in this browser. A per-browser viewer preference, not club data. */
export const TOUR_SEEN_KEY = "platypus.v1.tour.seen"
/** Dispatched on window to open the tour from its first slide. */
export const OPEN_TOUR_EVENT = "platypus:open-tour"

// With storage blocked (private mode, a strict browser setting) the choice lasts until reload.
let seenInMemory = false

/** True when the tour was closed before in this browser. */
export function hasSeenTour(): boolean {
  if (seenInMemory) return true
  try { return window.localStorage.getItem(TOUR_SEEN_KEY) === "1" } catch { return false }
}

/** Remember that the tour was seen, so it does not open by itself again. */
export function markTourSeen(): void {
  seenInMemory = true
  try { window.localStorage.setItem(TOUR_SEEN_KEY, "1") } catch { /* storage unavailable: the memory copy holds */ }
}

/**
 * True when any of the given query strings asks for the tour (`tour=1`). The app uses a HashRouter, so a link may carry the
 * parameter before the `#` (window.location.search) or after it (the router's search); both are passed in.
 */
export function tourRequested(...searches: (string | undefined)[]): boolean {
  return searches.some(search => {
    if (!search) return false
    try { return new URLSearchParams(search.startsWith("?") ? search.slice(1) : search).get("tour") === "1" } catch { return false }
  })
}

/**
 * Whether the tour opens by itself: only on a first visit, never in an automated browser (navigator.webdriver, so the browser
 * tests and the word-count script are not covered by a dialog) and never in unit tests (mode "test").
 */
export function shouldAutoOpenTour(o: { seen: boolean; webdriver: boolean; mode: string | undefined }): boolean {
  return !o.seen && !o.webdriver && o.mode !== "test"
}

/** Open the tour from its first slide, wherever it is mounted. */
export function openTour(): void {
  window.dispatchEvent(new Event(OPEN_TOUR_EVENT))
}
