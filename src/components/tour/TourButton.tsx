import { openTour } from "./tourState"

/** "Take the tour" at the bottom of the side navigation: opens the feature tour from its first slide. Looks like a nav item. */
export function TourButton() {
  return <button type="button" className="nav-tour" data-testid="tour-replay" onClick={() => openTour()}>
    <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9" /><path d="M10 8.5v7l5.5-3.5z" />
    </svg>
    <span>Take the tour</span>
  </button>
}
