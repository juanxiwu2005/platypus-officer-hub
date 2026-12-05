import HandoverReadings from "./HandoverReadings"
import OnboardingChecklist from "./OnboardingChecklist"
import { useManagedBy } from "./ManagedBy"

/**
 * Settings › People & teams › New officers (DECISIONS §2d, §8, 2026-12-05): what the club gives a new officer, moved here from the
 * former "Onboarding & handover" tab. The handover readings come first, always open; the onboarding checklist matrix below them.
 * Whoever may change onboarding (`onboarding.edit`) edits both; everyone else reads them, with the same "Managed by …" line as
 * every read-only Settings section. Its own chunk, loaded when the view opens.
 */
export default function NewOfficers() {
  const readOnly = useManagedBy("onboarding.edit")
  return <div className="pp-officers" data-testid="new-officers">
    {readOnly && <p className="st-readonly" data-testid="new-officers-read-only">{readOnly}</p>}
    <fieldset className="st-body" disabled={!!readOnly}>
      <HandoverReadings />
      <OnboardingChecklist />
    </fieldset>
  </div>
}
