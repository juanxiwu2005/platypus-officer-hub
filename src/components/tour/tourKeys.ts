/**
 * The one tour name that the side navigation's "Take the tour" button needs on every page. It lives apart from tourState.ts so
 * the rest of the tour stays out of the entry bundle (e2e/bundle-performance.spec.ts).
 */

/** localStorage key: "1" once the tour was closed in this browser. A per-browser viewer preference, not club data. */
export const TOUR_SEEN_KEY = "platypus.v1.tour.seen"
