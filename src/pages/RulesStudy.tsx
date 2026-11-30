import { useState } from "react"
import { Link } from "react-router-dom"
import { useStore } from "../data/store"
import { PageHead } from "../components/Page"
import { CHAPTERS } from "../data/learning/content"
import type { ChapterId } from "../data/learning/types"
import { CardDeck, ChapterList, ReadingList, fraction } from "../components/learn"
import { currentHandoverStep, HANDOVER_STEP_IDS, handoverSteps, myIncomingRoleId } from "../lib/handoverSteps"
import { useReadings } from "./handover/useReadings"

/**
 * Rules → Study (Juanxi, 2026-11-29): the club's readings (Settings → Onboarding, 2026-11-30; default the six school documents),
 * then the rule-card chapters, on one page. Read the documents first, then flip the cards; each chapter keeps its read-first hint
 * while its school document is on the list. A reading can be marked read once its link was opened (open first, as in the
 * handover). Everyone studies, and progress is the viewer's own (learnAction). Loaded lazily from Rules (`/rules?view=study`), so
 * the card content never reaches the startup bundle (guarded by src/test/learningBundle.test.ts). A next officer
 * (myIncomingRoleId) also gets one line back to their handover, which counts the same progress
 * (docs/feedback-fix/HANDOFF_FIVE_STEP_CONTRACT.md §5).
 */

const REQUIRED_CARDS = CHAPTERS.filter(c => c.required).flatMap(c => c.cards.map(card => card.id))

export default function RulesStudy() {
  const { state } = useStore()
  const { items, known, readIds, titles, onOpen, onToggle, readFirst, dispatch } = useReadings()
  const [open, setOpen] = useState<ChapterId | null>(null)
  const [optional, setOptional] = useState(false)
  const readCount = items.filter(item => item.read).length
  const knownCount = REQUIRED_CARDS.filter(id => known.has(id)).length
  const chapter = open ? CHAPTERS.find(c => c.id === open) : undefined
  const handover = myIncomingRoleId(state)

  return <>
    <PageHead path="/rules" title="Study the rules" actions={<Link className="btn small" to="/rules">Back to rules</Link>} />
    {handover && <p className="lp-handover-link" data-testid="study-handover-link">
      <span>{`Your handover: step ${currentHandoverStep(handoverSteps(state, handover)) + 1} of ${HANDOVER_STEP_IDS.length}`}</span>
      <Link className="btn small" to={`/handoff/${encodeURIComponent(handover)}`} aria-label="Open your handover">Open</Link>
    </p>}
    <section className="card stack" aria-labelledby="study-reading-title" data-testid="study-reading">
      <header className="action-row">
        <h2 id="study-reading-title">1. Read first</h2>
        <span className="small muted" data-testid="study-reading-count">{`${fraction(readCount, items.length)} read`}</span>
      </header>
      <ReadingList items={items} onOpen={onOpen} onToggle={onToggle} />
    </section>
    <section className="card stack" aria-labelledby="study-cards-title" data-testid="study-cards">
      <header className="action-row">
        <h2 id="study-cards-title">2. Rule cards</h2>
        <span className="small muted" data-testid="study-cards-count">{`${fraction(knownCount, REQUIRED_CARDS.length)} known`}</span>
      </header>
      <ChapterList chapters={CHAPTERS} known={known} readIds={readIds} readingTitles={titles} onOpen={setOpen} showOptional={optional} />
      <div className="action-row"><button type="button" className="btn small" aria-pressed={optional} onClick={() => setOptional(o => !o)}>{optional ? "Hide optional" : "Show optional"}</button></div>
    </section>
    {chapter && <CardDeck chapter={chapter} known={known} onClose={() => setOpen(null)}
      onMark={(cardId, k) => dispatch({ type: "learnAction", action: { kind: "card", cardId, known: k } })}
      readFirst={readFirst(chapter)} />}
  </>
}
