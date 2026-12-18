import { DEMO_LIMIT_WORDS } from "./limits"

/** A slim line above the demo: what this page is, that nothing is kept, and the way to a real club. */
export function DemoBanner() {
  return <div className="demo-banner" role="note" data-testid="public-demo-banner">
    <span><b>Demo club.</b> Every name is made up. Nothing you do here is saved: reload the page to start over. {DEMO_LIMIT_WORDS}</span>
    <a href="/" className="demo-banner-link">Create your own club</a>
  </div>
}
