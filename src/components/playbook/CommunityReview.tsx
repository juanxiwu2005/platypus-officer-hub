import { useState } from "react"
import { PLAYBOOK_CATEGORIES } from "../../data/playbook"
import type { CommunityReviewItem } from "../../server/client/playbookCommunity"
import { dayLabel } from "./shared"

const categoryLabel = (id: string) => PLAYBOOK_CATEGORIES.find(c => c.id === id)?.label ?? id

/**
 * A community admin's review list (src/server/community/handler.ts): each answer a club President submitted, oldest first, with
 * its question, category and club. Approve adds it to every club's "Our community"; Decline keeps it out. Nothing is merged or
 * edited here (Juanxi's choice A, 2026-12-11): a near-copy is declined, and the writer was shown similar questions already.
 */
export function CommunityReview({ items, decide }: { items: CommunityReviewItem[]; decide: (id: string, decision: "approve" | "decline") => Promise<void> }) {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const act = async (id: string, decision: "approve" | "decline") => {
    setBusy(id); setError(null)
    try { await decide(id, decision) }
    catch { setError("That review was not saved. Try again.") }
    finally { setBusy(null) }
  }
  return <section className="card pb-review" aria-label="Community submissions" data-testid="pb-review">
    <h2 className="pb-review-title">Community submissions</h2>
    {error && <p className="late-text small" role="alert">{error}</p>}
    {items.length
      ? <ul className="pb-review-list">
        {items.map(item => <li key={item.id} className="pb-review-item" data-testid="pb-review-item">
          <p className="pb-review-q"><strong>{item.question}</strong></p>
          <p className="pb-review-a">{item.answer}</p>
          <p className="small muted">{categoryLabel(item.category)} · {item.clubName} · <time dateTime={item.submittedOn}>{dayLabel(item.submittedOn)}</time></p>
          <div className="action-row">
            <button type="button" className="btn btn-primary small" disabled={busy !== null} onClick={() => void act(item.id, "approve")}>Approve</button>
            <button type="button" className="btn small" disabled={busy !== null} onClick={() => void act(item.id, "decline")}>Decline</button>
          </div>
        </li>)}
      </ul>
      : <p className="empty">Nothing is waiting for review.</p>}
  </section>
}
