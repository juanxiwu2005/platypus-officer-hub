import type { ReadingId } from "../../data/learning/types"
import { Icons } from "../icons"
import { RevealTip } from "./RevealTip"

export interface ReadingItem { id: ReadingId; title: string; why: string; href: string | null; read: boolean }
export interface ReadingListProps {
  items: ReadingItem[]
  onToggle(id: ReadingId, read: boolean): void
  /** Show the state only (someone else's list): no toggle buttons. */
  readOnly?: boolean
  /**
   * The handover's reading step (src/pages/handover/LearnSteps.tsx): the "why" line shows under each title instead of behind
   * an (i) card, and the toggle keeps one label ("I read this") with a check while it is pressed. Rules → Study leaves it off.
   */
  handover?: boolean
}

/** The required reading, one compact row each. Without `handover`, the "why" line is in the DOM only while its (i) card is open. */
export function ReadingList({ items, onToggle, readOnly, handover }: ReadingListProps) {
  return <ul className={`lp-reading ctl-sm${handover ? " lp-reading-handover" : ""}`} data-testid="reading-list">
    {items.map(item => <li key={item.id} className={item.read ? "is-read" : undefined}>
      <span className="lp-reading-title">
        {item.href ? <a href={item.href} target="_blank" rel="noopener noreferrer" aria-label={`${item.title} (opens in a new tab)`}>{item.title}</a> : item.title}
        {handover && <span className="lp-reading-why">{item.why}</span>}
      </span>
      {!handover && <RevealTip label={`Why read ${item.title}`}>{item.why}</RevealTip>}
      {readOnly
        ? item.read && <span className="lp-read-state">{Icons.check}Read</span>
        : handover
          ? <button type="button" className="btn lp-read-btn" aria-pressed={item.read} aria-label={`I read this: ${item.title}`} onClick={() => onToggle(item.id, !item.read)}>{item.read && Icons.check}I read this</button>
          : <button type="button" className="btn lp-read-btn" aria-pressed={item.read} aria-label={`Mark read: ${item.title}`} onClick={() => onToggle(item.id, !item.read)}>{item.read ? <>{Icons.check}Read</> : "Mark read"}</button>}
    </li>)}
  </ul>
}
