import { useEffect, useRef, type CSSProperties } from "react"
import { prefersReducedMotion } from "../../lib/motion"
import { onboardingCopy } from "../copy"
import { useOnboardingDraft } from "../draft"
import { SetupScreen } from "./setup/Screen"

const text = onboardingCopy.founder.mission
const MAX_MISSION = 300

/**
 * Founder screen 2 (ob-7): the club's mission in one sentence. Six concrete ideas from different kinds of clubs sit under the field; choosing one types it into the
 * field (two letters a frame, at once under Reduce Motion), and it can then be edited. Ask reads the mission as part of the club's context.
 */
export function Mission() {
  const { draft, update } = useOnboardingDraft()
  const mission = draft.club.mission
  const field = useRef<HTMLInputElement>(null)
  const typing = useRef<number | null>(null)
  useEffect(() => () => { if (typing.current) window.clearInterval(typing.current) }, [])
  const set = (value: string) => update(d => ({ ...d, missionTouched: true, club: { ...d.club, mission: value } }))
  const choose = (idea: string) => {
    if (typing.current) window.clearInterval(typing.current)
    set(idea)
    const el = field.current
    if (!el || prefersReducedMotion()) return
    // The field shows the sentence arriving; the draft already holds all of it, so Continue never waits for the typing.
    let shown = 0
    el.value = ""
    typing.current = window.setInterval(() => {
      shown += 2
      el.value = idea.slice(0, shown)
      if (shown >= idea.length && typing.current) { window.clearInterval(typing.current); typing.current = null; el.value = idea }
    }, 16)
  }
  const club = draft.club.name.trim() || text.titleFallback
  return <SetupScreen id="ob-mission" title={text.title.replace("{club}", club)} canNext={mission.trim().length > 0} enterHint>
    <label className="ob7-field"><span className="sr-only">{text.field}</span>
      <input ref={field} className="ob7-big" value={mission} maxLength={MAX_MISSION} autoComplete="off" autoFocus placeholder={text.example} aria-label={text.field}
        onChange={event => { if (typing.current) { window.clearInterval(typing.current); typing.current = null } set(event.target.value) }} />
    </label>
    <ul className="ob7-ideas" aria-label={text.presetsLabel}>
      {text.presets.map((idea, i) => <li key={idea} style={{ "--ob7-i": i } as CSSProperties}>
        <button type="button" className="ob7-idea" aria-pressed={mission === idea} onClick={() => choose(idea)}><span aria-hidden="true">{i + 1}</span>{idea}</button>
      </li>)}
    </ul>
  </SetupScreen>
}
