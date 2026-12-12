import { useState } from "react"
import { MyAvailability, hasWeeklyAvailability } from "../../components/MyAvailability"
import { onboardingCopy } from "../copy"
import { useFlow } from "../engine/useFlow"
import { MemberStrip } from "./invitation/MemberStrip"
import { StepFooter } from "./invitation/StepFooter"
import { usePreview } from "./invitation/usePreview"

const c = onboardingCopy.member.availability

/**
 * Member screen 3 of 4 (Juanxi, 2026-12-12): Team > Meeting time > My availability, required for every officer, because a meeting time is
 * what presidents struggle with most. The same grid as Team (src/components/MyAvailability.tsx), editable from the start on Every week.
 * Each change is saved at once through the store, so on the server it is the signed-in seat's own save. Continue says why it cannot go on
 * until at least one usual half hour is marked. In the local preview the previewed officer's times are saved with the club's invite code.
 */
export function MemberAvailability() {
  const preview = usePreview()
  const flow = useFlow()
  const [tried, setTried] = useState(false)
  const { state, person } = preview
  if (!person) return null
  const has = hasWeeklyAvailability(person, state.today)
  const own = person.id === state.viewerId
  return <form noValidate className="ob-m-page" onSubmit={event => { event.preventDefault(); if (has) flow?.next(); else setTried(true) }}>
    <section className="ob-card ob-m-card">
      <MemberStrip preview={preview} />
      <h1>{c.title}</h1>
      <p className="small muted">{c.lead}</p>
      <div className="ob-avail" data-testid="onboarding-availability">
        <MyAvailability key={person.id} onboarding personId={person.id} invite={own ? undefined : state.org.inviteCode} />
      </div>
      {tried && !has && <p role="alert" className="ob-m-error" data-testid="availability-required">{c.required}</p>}
    </section>
    <StepFooter onBack={() => { flow?.back() }} blocked={!has} />
  </form>
}
