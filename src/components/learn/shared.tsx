import type { CSSProperties } from "react"
import type { StationId } from "../../data/learning/types"

/** The five stations of the handoff learning path, in order, with their on-screen names. */
export const STATION_ORDER: readonly StationId[] = ["reading", "cards", "handbook", "firstWeek", "day30"]
export const STATION_LABELS: Record<StationId, string> = {
  reading: "Reading",
  cards: "Rule cards",
  handbook: "Handbook",
  firstWeek: "First week",
  day30: "Day 30",
}
/** Read by screen readers for a stop that waits for the role to be handed over. */
export const NOT_IN_HANDOFF = "starts when your role is handed over"

/**
 * "3/8" as one text node: the page word counter joins text nodes with spaces, so `{done}/{total}` in JSX would count
 * as two words instead of one.
 */
export const fraction = (done: number, total: number) => `${done}/${total}`

/** A thin progress bar. It carries no words of its own; its meaning is in the aria-label. */
export function Bar({ value, max, label }: { value: number; max: number; label: string }) {
  const p = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0
  return <span className={`lp-bar${max > 0 && value >= max ? " full" : ""}`} role="img" aria-label={label} style={{ "--lp-p": String(p) } as CSSProperties}><span /></span>
}
