import { useId, useMemo, useRef, useState } from "react"
import { Link } from "react-router-dom"
import { useStore } from "../../data/store"
import { POLICY_CATALOG } from "../../data/policyCatalog"
import { CHAPTERS, REQUIRED_READING } from "../../data/learning/content"
import { progressOf } from "../../data/learning/progress"
import type { ChapterId, ReadingId } from "../../data/learning/types"
import { CardDeck, ChapterList, ReadingList, type ReadingItem } from "../../components/learn"
import { handoverLeadId } from "../../lib/handoverSteps"
import { fmtLong } from "../../lib/dates"

/**
 * The next officer's part of the five-step handover (docs/feedback-fix/HANDOFF_FIVE_STEP_CONTRACT.md §5): step 2 (read the six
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

const href = (recordId: string) => POLICY_CATALOG.find(p => p.recordId === recordId)?.sourceUrl ?? null
const READING_TITLES = Object.fromEntries(REQUIRED_READING.map(r => [r.id, r.title])) as Record<ReadingId, string>
const REQUIRED = CHAPTERS.filter(c => c.required)
const REQUIRED_CARDS = REQUIRED.flatMap(c => c.cards.map(card => card.id))

export default function LearnSteps({ roleId, step, readOnly }: LearnStepsProps) {
  if (step === "read") return readOnly ? <ReadDone /> : <ReadStep />
  if (step === "cards") return readOnly ? <CardsDone /> : <CardsStep />
  return <MeetStep roleId={roleId} />
}

/** Step 2 once done: the six readings (links still open), with no "I read this" toggles. The count is in the step's heading. */
function ReadDone() {
  const { readIds } = useMyProgress()
  const items: ReadingItem[] = REQUIRED_READING.map(r => ({ id: r.id, title: r.title, why: r.why, href: href(r.policyRecordId), read: readIds.has(r.id) }))
  return <div className="lp-step stack" data-testid="learn-read-done">
    <ReadingList handover readOnly items={items} onToggle={() => {}} />
  </div>
}

/** Step 3 once done: each required chapter's count, with no card deck. */
function CardsDone() {
  const { known, readIds } = useMyProgress()
  return <div className="lp-step stack" data-testid="learn-cards-done">
    <ChapterList chapters={REQUIRED} known={known} readIds={readIds} readingTitles={READING_TITLES} onOpen={() => {}} countInWords readOnly />
    <p className="small muted">Practice any time in <Link to="/rules?view=study">Rules → Study</Link>.</p>
  </div>
}

function useMyProgress() {
  const { state, dispatch } = useStore()
  const progress = progressOf(state, state.viewerId)
  const known = useMemo(() => new Set(progress.known), [progress])
  const readIds = useMemo(() => new Set(progress.read), [progress])
  return { known, readIds, dispatch }
}

/** Step 2: the six readings, each with its link (a new tab), its one-line why and an "I read this" toggle. */
function ReadStep() {
  const { readIds, dispatch } = useMyProgress()
  const items: ReadingItem[] = REQUIRED_READING.map(r => ({ id: r.id, title: r.title, why: r.why, href: href(r.policyRecordId), read: readIds.has(r.id) }))
  const n = items.filter(item => item.read).length
  return <div className="lp-step stack" data-testid="learn-read">
    <p className="lp-step-count" role="status" data-testid="learn-read-count">{`${n} of ${items.length} read`}</p>
    <ReadingList handover items={items} onToggle={(readingId, read) => dispatch({ type: "learnAction", action: { kind: "read", readingId, read } })} />
  </div>
}

/** Step 3: the required chapters with their counts; a chapter opens the card deck (Know it / Again). */
function CardsStep() {
  const { known, readIds, dispatch } = useMyProgress()
  const [open, setOpen] = useState<ChapterId | null>(null)
  const n = REQUIRED_CARDS.filter(id => known.has(id)).length
  const chapter = open ? REQUIRED.find(c => c.id === open) : undefined
  const first = chapter?.readFirst ? REQUIRED_READING.find(r => r.id === chapter.readFirst) : undefined
  return <div className="lp-step stack" data-testid="learn-cards">
    <p className="lp-step-count" role="status" data-testid="learn-cards-count">{`${n} of ${REQUIRED_CARDS.length} cards known`}</p>
    <ChapterList chapters={REQUIRED} known={known} readIds={readIds} readingTitles={READING_TITLES} onOpen={setOpen} countInWords />
    {chapter && <CardDeck chapter={chapter} known={known} onClose={() => setOpen(null)}
      onMark={(cardId, k) => dispatch({ type: "learnAction", action: { kind: "card", cardId, known: k } })}
      readFirst={first ? { title: first.title, read: readIds.has(first.id), href: href(first.policyRecordId) } : undefined} />}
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
  // "The president" unless someone else acts as the president (the vice president, for the President role).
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
    {!m?.incomingOn && <div className="ctl-row">
      <button type="button" className="btn btn-primary" disabled={!canConfirm} aria-describedby={stateId} onClick={confirm} data-testid="learn-meet-confirm">Confirm</button>
    </div>}
  </div>
}
