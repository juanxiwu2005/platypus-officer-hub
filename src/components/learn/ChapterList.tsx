import type { Chapter, ChapterId, ReadingId } from "../../data/learning/types"
import { Bar, fraction } from "./shared"

export interface ChapterListProps {
  chapters: Chapter[]
  known: ReadonlySet<string>
  readIds: ReadonlySet<ReadingId>
  /** Titles of the readings on the club's list, for the "Read … first" hint; a chapter whose document is not listed shows none. */
  readingTitles: Partial<Record<ReadingId, string>>
  onOpen(chapterId: ChapterId): void
  /** Optional chapters are hidden unless this is set. */
  showOptional?: boolean
  /** Counts read "3 of 8" instead of "3/8" (the handover's card step, which no word budget measures). */
  countInWords?: boolean
  /** Counts only, no buttons (a handover step that is already done). */
  readOnly?: boolean
}

/** One row per chapter: title, Required pill, known/total with a thin bar, and a read-first hint while that reading is unread. */
export function ChapterList({ chapters, known, readIds, readingTitles, onOpen, showOptional, countInWords, readOnly }: ChapterListProps) {
  return <ul className="lp-chapters" data-testid="chapter-list">
    {chapters.filter(c => showOptional || c.required).map(c => {
      const total = c.cards.length
      const done = c.cards.filter(card => known.has(card.id)).length
      const first = c.readFirst && !readIds.has(c.readFirst) ? readingTitles[c.readFirst] ?? null : null
      const body = <>
        <span className="lp-chapter-title">{c.title}{c.required && <span className="pill sm lp-req">Required</span>}</span>
        {first && !readOnly && <span className="lp-chapter-hint" data-testid="chapter-read-first">{`Read ${first} first`}</span>}
        <span className="lp-chapter-meter"><Bar value={done} max={total} label={`${done} of ${total} cards known`} /><span className="lp-count">{countInWords ? `${done} of ${total}` : fraction(done, total)}</span></span>
      </>
      return <li key={c.id}>
        {readOnly ? <div className="lp-chapter" data-testid={`chapter-${c.id}`}>{body}</div>
          : <button type="button" className="lp-chapter" onClick={() => onOpen(c.id)} data-testid={`chapter-${c.id}`}>{body}</button>}
      </li>
    })}
  </ul>
}
