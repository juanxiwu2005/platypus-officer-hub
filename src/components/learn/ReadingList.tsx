import type { ReadingId } from "../../data/learning/types"
import { Icons } from "../icons"
import { RevealTip } from "./RevealTip"

export interface ReadingItem { id: ReadingId; title: string; why: string; href: string | null; read: boolean }
export interface ReadingListProps {
  items: ReadingItem[]
  onToggle(id: ReadingId, read: boolean): void
  /** Show the state only (someone else's list): no toggle buttons. */
  readOnly?: boolean
}

/** The required reading, one compact row each. The "why" line is in the DOM only while its (i) card is open. */
export function ReadingList({ items, onToggle, readOnly }: ReadingListProps) {
  return <ul className="lp-reading ctl-sm" data-testid="reading-list">
    {items.map(item => <li key={item.id} className={item.read ? "is-read" : undefined}>
      <span className="lp-reading-title">{item.href ? <a href={item.href} target="_blank" rel="noopener noreferrer">{item.title}</a> : item.title}</span>
      <RevealTip label={`Why read ${item.title}`}>{item.why}</RevealTip>
      {readOnly
        ? item.read && <span className="lp-read-state">{Icons.check}Read</span>
        : <button type="button" className="btn lp-read-btn" aria-pressed={item.read} aria-label={`Mark read: ${item.title}`} onClick={() => onToggle(item.id, !item.read)}>{item.read ? <>{Icons.check}Read</> : "Mark read"}</button>}
    </li>)}
  </ul>
}
