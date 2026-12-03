import { useId, type MouseEvent } from "react"
import type { ReadingId } from "../../data/learning/types"
import { Icons } from "../icons"
import { RevealTip } from "./RevealTip"

export interface ReadingItem {
  id: ReadingId
  title: string
  /** One line on why to read it; a club's own link may have none. */
  why?: string
  href: string | null
  read: boolean
  /** The viewer opened its link (open first, 2026-11-30): only then may it be marked read. */
  opened?: boolean
  /** Club-written text (a club link, or a changed school item): the research log gets fixed names and no address for it. */
  custom?: boolean
}
export interface ReadingListProps {
  items: ReadingItem[]
  onToggle(id: ReadingId, read: boolean): void
  /** The viewer opened an item's link (a click, a middle click or Enter on it). Not called in a read-only list. */
  onOpen?(id: ReadingId): void
  /** Show the state only (someone else's list): no toggle buttons. */
  readOnly?: boolean
  /**
   * The handover's reading step (src/pages/handover/LearnSteps.tsx): the "why" line shows under each title instead of behind
   * an (i) card, and the toggle keeps one label ("I read this") with a check while it is pressed. Rules → Study leaves it off.
   */
  handover?: boolean
}

/**
 * The reading list, one compact row each. Without `handover`, the "why" line is in the DOM only while its (i) card is open.
 * Open first (Juanxi 2026-11-30): an item's toggle is disabled, with "Open it first" under it, until its link was opened; an item
 * already marked read keeps its toggle, so it can still be unmarked.
 */
export function ReadingList({ items, onToggle, onOpen, readOnly, handover }: ReadingListProps) {
  const hint = useId()
  // A click (or Enter, which clicks a link) and a middle click both open the link in a new tab.
  const opened = (id: ReadingId) => (e: MouseEvent) => { if (!readOnly && (e.type === "click" || e.button === 1)) onOpen?.(id) }
  return <ul className={`lp-reading ctl-sm${handover ? " lp-reading-handover" : ""}`} data-testid="reading-list">
    {items.map(item => {
      // An item with no link has nothing to open, so it is never locked.
      const locked = !item.read && !item.opened && !!item.href
      const hintId = `${hint}-${item.id}`
      const logName = item.custom ? { "data-log-name": handover ? "I read this (club reading)" : "Mark read (club reading)" } : {}
      const toggle = { "aria-pressed": item.read, disabled: locked, "aria-describedby": locked ? hintId : undefined, onClick: () => onToggle(item.id, !item.read), ...logName }
      return <li key={item.id} className={item.read ? "is-read" : undefined} data-reading-id={item.id}>
        <span className="lp-reading-title">
          {item.href
            ? <a href={item.href} target="_blank" rel="noopener noreferrer" aria-label={`${item.title} (opens in a new tab)`} onClick={opened(item.id)} onAuxClick={opened(item.id)}
              {...(item.custom ? { "data-log-name": "Club reading", "data-log-href": "omit" } : {})}>{item.title}</a>
            : item.title}
          {handover && item.why && <span className="lp-reading-why">{item.why}</span>}
        </span>
        {!handover && item.why && <RevealTip label={`Why read ${item.title}`} logName={item.custom ? "Why read (club reading)" : undefined}>{item.why}</RevealTip>}
        {readOnly
          ? item.read && <span className="lp-read-state">{Icons.check}Read</span>
          : <span className="lp-read-act">
            {handover
              ? <button type="button" className="btn lp-read-btn" aria-label={`I read this: ${item.title}`} {...toggle}>{item.read && Icons.check}I read this</button>
              : <button type="button" className="btn lp-read-btn" aria-label={`Mark read: ${item.title}`} {...toggle}>{item.read ? <>{Icons.check}Read</> : "Mark read"}</button>}
            {locked && <span id={hintId} className="lp-read-hint">Open it first</span>}
          </span>}
      </li>
    })}
  </ul>
}
