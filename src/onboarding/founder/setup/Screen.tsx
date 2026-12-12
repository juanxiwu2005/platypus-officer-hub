import { useState, type FormEvent, type ReactNode } from "react"
import { onboardingCopy } from "../../copy"
import { useFlow, type FlowApi } from "../../engine/useFlow"

/**
 * The frame every ob-7 founder screen shares (design A, Juanxi 2026-12-02): one large question, its answer, and a footer with Back and
 * Continue. A new screen rises in from below after Continue and drops in from above after Back (transform and opacity only; Reduce Motion
 * makes it a plain switch through the motion tokens). Enter in a text field continues when the screen allows it.
 */
let lastMove: "forward" | "back" = "forward"
/** Move through the flow, remembering the direction so the next screen enters from the right side. */
export function moveForward(flow: FlowApi) { lastMove = "forward"; flow.next() }
export function moveBack(flow: FlowApi) { lastMove = "back"; flow.back() }

export interface SetupScreenProps {
  id: string; title: string; children: ReactNode
  canNext?: boolean; onNext?: () => void; nextLabel?: string
  /** Continue looks unavailable (aria-disabled) but still calls onNext, so the screen can say why on press. */
  nextBlocked?: boolean
  back?: boolean; enterHint?: boolean; wide?: boolean; footer?: ReactNode
}
export function SetupScreen({ id, title, children, canNext = true, onNext, nextLabel, nextBlocked = false, back = true, enterHint = false, wide = false, footer }: SetupScreenProps) {
  const flow = useFlow()
  const [dir] = useState(() => lastMove)
  if (!flow) return null
  const next = () => { if (!canNext) return; if (onNext) onNext(); else moveForward(flow) }
  const submit = (e: FormEvent) => { e.preventDefault(); next() }
  return <section className={`ob7-screen${wide ? " is-wide" : ""}`} data-dir={dir} aria-labelledby={`${id}-h`}>
    <form className="ob7-form" onSubmit={submit} noValidate>
      <h1 id={`${id}-h`} className="ob7-q">{title}</h1>
      <div className="ob7-body">{children}</div>
      {/* A hidden submit button lets Enter in a single text field continue, as forms do. */}
      <button type="submit" hidden tabIndex={-1} aria-hidden="true" />
    </form>
    <div className="ob7-foot">
      {back && flow.index > 0 ? <button type="button" className="btn btn-quiet" onClick={() => moveBack(flow)}>{onboardingCopy.back}</button> : <span />}
      {enterHint ? <span className="ob7-hint small muted" aria-hidden="true"><kbd>Enter</kbd> {onboardingCopy.enterHint}</span> : <span />}
      <div className="ob7-foot-end">{footer}<button type="button" className="btn btn-primary" disabled={!canNext} aria-disabled={nextBlocked || undefined} onClick={next}>{nextLabel ?? onboardingCopy.next}</button></div>
    </div>
  </section>
}
