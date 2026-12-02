import { useEffect, useRef, type CSSProperties, type ReactNode } from "react"
import { prefersReducedMotion } from "../../lib/motion"
import { onboardingCopy } from "../copy"
import { useOnboardingDraft } from "../draft"
import { useFlow } from "../engine/useFlow"
import { ConstitutionImport } from "./Constitution"
import { applyRead } from "./constitution/useReading"
import { rolesForStart, type SetupStart } from "./setup/groups"
import { moveForward, SetupScreen } from "./setup/Screen"

const c = onboardingCopy.founder.start

const ICONS: Record<SetupStart, ReactNode> = {
  standard: <svg viewBox="0 0 44 34" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><rect x="16" y="2" width="12" height="8" rx="2" /><rect x="2" y="24" width="12" height="8" rx="2" /><rect x="16" y="24" width="12" height="8" rx="2" /><rect x="30" y="24" width="12" height="8" rx="2" /><path d="M22 10v7M8 24v-7h28v7M22 17v7" /></svg>,
  constitution: <svg viewBox="0 0 44 34" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M12 2h14l6 6v24H12z" /><path d="M26 2v6h6M16 16h12M16 21h12M16 26h8" /></svg>,
  solo: <svg viewBox="0 0 44 34" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="22" cy="11" r="6" /><path d="M11 32c1-7 6-10 11-10s10 3 11 10" /></svg>,
}
const OPTIONS: { value: SetupStart; title: string; note: string }[] = [
  { value: "standard", title: c.standard, note: c.standardNote },
  { value: "constitution", title: c.constitution, note: c.constitutionNote },
  { value: "solo", title: c.solo, note: c.soloNote },
]

/**
 * Founder screen 3 (ob-7): how the team starts. Standard officers and Just me fill in the roles and move on by themselves; the constitution
 * opens the existing reading inline (sample, file or pasted text): the standard officers stand in until the AI's roles arrive, and they are
 * applied unless the president has already edited the chart. Each choice starts the roles over; the president's own seat is kept.
 */
export function Start() {
  const { draft, update } = useOnboardingDraft()
  const flow = useFlow()
  const advance = useRef<number | null>(null)
  useEffect(() => () => { if (advance.current) window.clearTimeout(advance.current) }, [])
  if (!flow) return null
  const choose = (start: SetupStart) => {
    if (advance.current) window.clearTimeout(advance.current)
    update(d => {
      const base = { ...d, start, structureTouched: false, roleTeams: {}, club: { ...d.club, ...rolesForStart(start, d.club) } }
      if (start !== "constitution") return base
      const next = { ...base, applied: false }
      return d.reading.status === "ready" ? applyRead(next, d.reading.read) : next
    })
    if (start !== "constitution") advance.current = window.setTimeout(() => moveForward(flow), prefersReducedMotion() ? 0 : 380)
  }
  const ready = draft.start === "standard" || draft.start === "solo" || (draft.start === "constitution" && !!draft.doc)
  return <SetupScreen id="ob-start" title={c.title} canNext={ready}>
    <div className="ob7-starts" role="group" aria-label={c.title}>
      {OPTIONS.map((o, i) => <button key={o.value} type="button" className="ob7-start" style={{ "--ob7-i": i } as CSSProperties} aria-pressed={draft.start === o.value} onClick={() => choose(o.value)}>
        {ICONS[o.value]}<b>{o.title}</b><span>{o.note}</span>
      </button>)}
    </div>
    {draft.start === "constitution" && <ConstitutionImport id="ob-const-import" />}
  </SetupScreen>
}
