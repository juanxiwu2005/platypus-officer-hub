import { useId, useState } from "react"
import { Link, useSearchParams } from "react-router-dom"
import { CHAPTERS } from "../../data/learning/content"
import { REQUIRED_CARD_COUNT } from "../../data/learning/progress"
import { useStore } from "../../data/store"
import { HANDOVER_STEP_IDS, HANDOVER_STEP_TITLES, visibleHandoverRoleIds, type HandoverStepId } from "../../lib/handoverSteps"
import HandoverReadings from "./HandoverReadings"
import OnboardingChecklist from "./OnboardingChecklist"
import { useManagedBy } from "./ManagedBy"
import { SettingsSection } from "./SettingsSection"
import "../../styles/st-04-handoff-review.css"

const ACTORS: Record<HandoverStepId, string> = {
  name: "Handover lead",
  read: "Next officer",
  cards: "Next officer",
  meet: "Lead and next officer",
  handover: "Handover lead",
}
const SAMPLE_CARD = CHAPTERS[0].cards[0]

/** Overview uses the handover's real step order. Only the club's readings and the one-on-one checklist are editable here. */
export default function OnboardingSettings() {
  const uid = useId()
  const { state } = useStore()
  const [params] = useSearchParams()
  const role = params.get("role")
  const handoff = role && visibleHandoverRoleIds(state).includes(role) ? `/handoff/${encodeURIComponent(role)}` : "/handoff"
  const readOnly = useManagedBy("onboarding.edit")
  const [open, setOpen] = useState<Partial<Record<HandoverStepId, boolean>>>({ read: true, meet: true })
  return <SettingsSection title="Onboarding" testId="onboarding-tab">
    <div className="form-stack" data-testid="new-officers">
      {readOnly && <p className="st-readonly" data-testid="new-officers-read-only">{readOnly}</p>}
      <ol className="st-handover-steps" role="list" aria-label="Handover steps">
        {HANDOVER_STEP_IDS.map((step, index) => {
          const preview = step !== "read" && step !== "meet"
          return <li key={step} data-testid={`onboarding-step-${step}`}>
            <div className="st-handover-step">
              <button type="button" className="st-handover-disclosure" aria-expanded={!!open[step]} aria-controls={`${uid}-${step}`}
                onClick={() => setOpen(value => ({ ...value, [step]: !value[step] }))}>
                <span className="st-handover-index" aria-hidden="true">{index + 1}</span>
                <span>{HANDOVER_STEP_TITLES[step]}</span>
                <span className="st-handover-actor">{ACTORS[step]}</span>
                <span className="st-handover-chevron" aria-hidden="true" />
              </button>
              {step === "name" && <Link to={handoff} className="link">Open Handoff</Link>}
            </div>
            {preview && <div className="st-handover-preview" id={`${uid}-${step}`} hidden={!open[step]}>
              {open[step] && <StepPreview step={step} handoff={handoff} />}
            </div>}
          </li>
        })}
      </ol>
      <div id={`${uid}-read`} hidden={!open.read}>
        <fieldset className="st-body" disabled={!!readOnly}><HandoverReadings /></fieldset>
      </div>
      <div id={`${uid}-meet`} hidden={!open.meet}>
        <p className="st-line">After the meeting, the handover lead marks it done and the next officer confirms.</p>
        <OnboardingChecklist />
      </div>
    </div>
  </SettingsSection>
}

function StepPreview({ step, handoff }: { step: "name" | "cards" | "handover"; handoff: string }) {
  if (step === "name") return <p>The President names the next officer. The Vice President usually leads the President’s own handover.</p>
  if (step === "handover") return <>
    <p>The handover lead confirms after the next officer reads the documents, studies the cards and confirms the one-on-one. The new officer then takes over the role and its open tasks.</p>
    <Link className="link" to={handoff}>Go to the handover</Link>
  </>
  return <>
    <p>The next officer reviews {REQUIRED_CARD_COUNT} required rule cards and marks each one known.</p>
    <details>
      <summary>{SAMPLE_CARD.question}</summary>
      <p>{SAMPLE_CARD.answer}</p>
    </details>
    <Link className="link" to="/rules?view=study">Open Rules study</Link>
  </>
}
