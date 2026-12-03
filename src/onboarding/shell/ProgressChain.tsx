import type { CSSProperties } from "react"
import { onboardingCopy } from "../copy"
import type { FlowSection, FlowStep } from "../engine/flows"

/**
 * The walkthrough's progress. Founder steps carry a section (ob-7): three labelled stages, Club, Team and Invite, joined by bars that fill as
 * the president moves through each stage's screens. The member preview keeps the product's chain of connected dots: the line to a finished
 * step grows in, skipped steps are hollow and dashed.
 */
export function ProgressChain({ steps, index, skipped }: { steps: FlowStep[]; index: number; skipped: string[] }) {
  if (steps.some(s => s.section)) return <SectionChain steps={steps} index={index} />
  return <ol className="ob-chain" aria-label={onboardingCopy.progress}>
    {steps.map((s, i) => {
      const state = i === index ? "now" : skipped.includes(s.id) ? "skipped" : i < index ? "done" : "todo"
      return <li key={s.id} className={`ob-dot is-${state}`} aria-current={i === index ? "step" : undefined}>
        <span className="ob-dot-mark" aria-hidden="true" />
        <span className="sr-only">{s.label}{state === "skipped" ? ", skipped" : state === "done" ? ", done" : ""}{s.optional && state === "todo" ? ", optional" : ""}</span>
      </li>
    })}
  </ol>
}

const SECTIONS: FlowSection[] = ["club", "team", "invite"]
function SectionChain({ steps, index }: { steps: FlowStep[]; index: number }) {
  return <ol className="ob7-chain" aria-label={onboardingCopy.progress}>
    {SECTIONS.map((section, n) => {
      const own = steps.map((s, i) => s.section === section ? i : -1).filter(i => i >= 0)
      const first = own[0] ?? 0, last = own[own.length - 1] ?? 0
      const state = index > last ? "done" : index >= first ? "now" : "todo"
      // The bar after a stage fills by the share of its screens already reached; it is full once the stage is done.
      const fill = state === "done" ? 1 : state === "now" ? (index - first + 1) / (own.length + 1) : 0
      return <li key={section} className={`ob7-stage is-${state}`} aria-current={state === "now" ? "step" : undefined}>
        <span className="ob7-stage-dot" aria-hidden="true">{state === "done" ? "✓" : n + 1}</span>
        <span className="ob7-stage-name">{onboardingCopy.sections[section]}<span className="sr-only">{state === "done" ? ", done" : ""}</span></span>
        {n < SECTIONS.length - 1 && <span className="ob7-stage-bar" aria-hidden="true"><i style={{ "--ob7-fill": fill } as CSSProperties} /></span>}
      </li>
    })}
  </ol>
}
