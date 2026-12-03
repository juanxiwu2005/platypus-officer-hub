import type { CSSProperties } from "react"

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
