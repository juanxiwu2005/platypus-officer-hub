import HandoverReadings from "./HandoverReadings"
import OnboardingChecklist from "./OnboardingChecklist"
import { useManagedBy } from "./ManagedBy"
import { SettingsSection } from "./SettingsSection"

/** The club's handover readings and the checklist used in the one-on-one (DECISIONS §13). */
export default function OnboardingSettings() {
  const readOnly = useManagedBy("onboarding.edit")
  return <SettingsSection title="Onboarding" testId="onboarding-tab">
    <div className="form-stack" data-testid="new-officers">
      {readOnly && <p className="st-readonly" data-testid="new-officers-read-only">{readOnly}</p>}
      <fieldset className="st-body" disabled={!!readOnly}><HandoverReadings /></fieldset>
      <OnboardingChecklist />
    </div>
  </SettingsSection>
}
