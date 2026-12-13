import { useId, useRef, useState } from "react"
import { Link } from "react-router-dom"
import { RULES_VISIBLE } from "../../routes"
import { useStore } from "../../data/store"
import { CHAPTERS } from "../../data/learning/content"
import type { ChapterId } from "../../data/learning/types"
import { CardDeck, ChapterList, ReadingList } from "../../components/learn"
import { handoverLeadId } from "../../lib/handoverSteps"
import { fmtLong } from "../../lib/dates"
import { useReadings } from "./useReadings"
import { ClubChecklist } from "./ClubChecklist"

/**
 * The next officer's part of the five-step handover (docs/feedback-fix/HANDOFF_FIVE_STEP_CONTRACT.md §5): step 2 (read the club's
 * documents), step 3 (the 75 required rule cards, chapters c1–c6) and their side of step 4 (confirm the one-on-one). The role page
 * (src/pages/handover/RolePage.tsx) loads this module lazily and renders one step at a time, under its own step heading.
 *
 * Progress is the viewer's own learning record, shared with Rules → Study (learnAction), so the role page should render the read and
 * cards steps for the next officer only. The card content (src/data/learning/content.ts) comes with this chunk and never reaches the
 * entry bundle (src/test/learningBundle.test.ts). Optional chapters stay in Rules → Study.
 */
export type LearnStep = "read" | "cards" | "meetIncoming"
export interface LearnStepsProps {
  roleId: string
  step: LearnStep
  /**
   * A done step (or any step after the handover): the readings or chapters with their state, and nothing to toggle, so reopening a
   * done step never undoes it. Practice stays open in Rules → Study.
   */
  readOnly?: boolean
}

const REQUIRED = CHAPTERS.filter(c => c.required)
const REQUIRED_CARDS = REQUIRED.flatMap(c => c.cards.map(card => card.id))

export default function LearnSteps({ roleId, step, readOnly }: LearnStepsProps) {
  if (step === "read") return readOnly ? <ReadDone /> : <ReadStep />
  if (step === "cards") return readOnly ? <CardsDone /> : <CardsStep />
  return <MeetStep roleId={roleId} />
}

/** Step 2 once done: the club's readings (links still open), with no "I read this" toggles. The count is in the step's heading. */
function ReadDone() {
  const { items } = useReadings()
  return <div className="lp-step stack" data-testid="learn-read-done">
    <ReadingList handover readOnly items={items} onToggle={() => {}} />
  </div>
}

/** Step 3 once done: each required chapter's count, with no card deck. */
function CardsDone() {
  const { known, readIds, titles } = useReadings()
  return <div className="lp-step stack" data-testid="learn-cards-done">
    <ChapterList chapters={REQUIRED} known={known} readIds={readIds} readingTitles={titles} onOpen={() => {}} countInWords readOnly />
    {RULES_VISIBLE && <p className="small muted">Practice any time in <Link to="/rules?view=study">Rules → Study</Link>.</p>}
  </div>
}

/**
 * Step 2: the club's readings (Settings → Onboarding; default the six school documents), each with its link (a new tab), its
 * one-line why and an "I read this" toggle that opens once its link was opened (open first, 2026-11-30).
 */
function ReadStep() {
  const { items, onOpen, onToggle } = useReadings()
  const n = items.filter(item => item.read).length
  return <div className="lp-step stack" data-testid="learn-read">
    <p className="lp-step-count" role="status" data-testid="learn-read-count">{`${n} of ${items.length} read`}</p>
    <ReadingList handover items={items} onOpen={onOpen} onToggle={onToggle} />
  </div>
}

/** Step 3: the required chapters with their counts; a chapter opens the card deck (Know it / Again). */
function CardsStep() {
  const { known, readIds, titles, readFirst, dispatch } = useReadings()
  const [open, setOpen] = useState<ChapterId | null>(null)
  const n = REQUIRED_CARDS.filter(id => known.has(id)).length
  const chapter = open ? REQUIRED.find(c => c.id === open) : undefined
  return <div className="lp-step stack" data-testid="learn-cards">
    <p className="lp-step-count" role="status" data-testid="learn-cards-count">{`${n} of ${REQUIRED_CARDS.length} cards known`}</p>
    <ChapterList chapters={REQUIRED} known={known} readIds={readIds} readingTitles={titles} onOpen={setOpen} countInWords />
    {chapter && <CardDeck chapter={chapter} known={known} onClose={() => setOpen(null)}
      onMark={(cardId, k) => dispatch({ type: "learnAction", action: { kind: "card", cardId, known: k } })}
      readFirst={readFirst(chapter)} />}
  </div>
}

/**
 * Step 4, the next officer's side: the planned day (the lead chooses it), where the step stands, and "Confirm" once the lead has
 * marked "We talked". The reducer (W1) accepts meetConfirm from the named next officer only, after presidentOn.
 */
function MeetStep({ roleId }: { roleId: string }) {
  const { state, dispatch } = useStore()
  const line = useRef<HTMLParagraphElement>(null)
  const stateId = useId()
  const record = state.handoffRoles.find(r => r.roleId === roleId)
  const m = record?.meeting
  const leadId = handoverLeadId(state, roleId)
  const presidentId = state.roles.find(r => r.fn === "president")?.holderId ?? null
  // "The president" unless someone else leads the handover. Since 2026-12-12 the president leads every role, so this is a guard.
  const lead = leadId && leadId !== presidentId ? state.people.find(p => p.id === leadId)?.name.split(" ")[0] ?? "The president" : "The president"
  const mine = !!record?.incomingId && record.incomingId === state.viewerId
  const canConfirm = mine && !record?.completed && !!m?.presidentOn && !m.incomingOn
  const status = m?.incomingOn ? `You confirmed on ${fmtLong(m.incomingOn)}.`
    : m?.presidentOn ? `${lead} marked it done on ${fmtLong(m.presidentOn)}. Confirm that you talked.`
    : `${lead} marks it once you have talked.`
  const confirm = () => {
    dispatch({ type: "handoffAction", action: { kind: "meetConfirm", roleId } })
    line.current?.focus()
  }
  return <div className="lp-step stack" data-testid="learn-meet">
    <p data-testid="learn-meet-day">{m?.on ? <>Planned for <b>{fmtLong(m.on)}</b></> : "No day planned yet."}</p>
    <p className="lp-step-count" role="status" ref={line} tabIndex={-1} id={stateId} data-testid="learn-meet-state">{status}</p>
    {/* The club checklist (HANDOVER_CHECKLIST_CONTRACT.md §4): the one-on-one's outline, tickable by the next officer too, so it
        comes before Confirm, and stays after the one-on-one and the handover. This is the next officer's half only; the lead's
        list is in the lead's step 4 in RolePage. */}
    {mine && <ClubChecklist roleId={roleId} />}
    {!m?.incomingOn && <div className="ctl-row">
      <button type="button" className="btn btn-primary" disabled={!canConfirm} aria-describedby={stateId} onClick={confirm} data-testid="learn-meet-confirm">Confirm</button>
    </div>}
  </div>
}
