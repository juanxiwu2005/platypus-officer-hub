import { useEffect, useState, type CSSProperties } from "react"
import { TEAM_TONES } from "../../engine/teamOrgChart"
import { onboardingCopy } from "../copy"
import { useOnboardingDraft } from "../draft"
import { addGroup, groupsError, isPresetGroup, removeGroup, renameGroup } from "./setup/groups"
import { SetupScreen } from "./setup/Screen"

const c = onboardingCopy.founder.groups

/**
 * Founder screen 4 (ob-7): the work groups, which are the organization's workflow teams (Settings → Roles & teams uses the same ones).
 * No chart yet: there are no people in groups until the next screen. Each group has its Settings colour; the four preset groups can be
 * renamed but not removed (they own the standard event steps), groups added here can be removed.
 */
export function Groups() {
  const { draft, update } = useOnboardingDraft()
  const [focusId, setFocusId] = useState<string | null>(null)
  useEffect(() => {
    if (!focusId) return
    const el = document.querySelector<HTMLInputElement>(`[data-group-input="${focusId}"]`)
    el?.focus(); el?.select(); setFocusId(null)
  }, [focusId])
  const error = groupsError(draft.teams)
  const add = () => { const made = addGroup(draft.teams); if (!made) return; update(d => ({ ...d, teams: made.teams })); setFocusId(made.id) }
  return <SetupScreen id="ob-groups" title={c.title} canNext={!error}>
    <ul className="ob7-groups">
      {draft.teams.map((t, i) => <li key={t.id} className={`ob7-group wfx-tone-${i % TEAM_TONES}`} style={{ "--ob7-i": i } as CSSProperties}>
        <span className="ob7-swatch" aria-hidden="true" />
        <input data-group-input={t.id} value={t.name} maxLength={80} aria-label={`${c.name} ${i + 1}`}
          onKeyDown={e => { if (e.key === "Enter") e.preventDefault() }}
          onChange={e => update(d => ({ ...d, teams: renameGroup(d.teams, t.id, e.target.value) }))} />
        {!isPresetGroup(t.id) && <button type="button" className="btn btn-quiet ob7-x" aria-label={`${c.remove} ${t.name}`} onClick={() => update(d => ({ ...d, ...removeGroup(d.teams, d.roleTeams, t.id) }))}>×</button>}
      </li>)}
    </ul>
    <div><button type="button" className="btn small" disabled={draft.teams.length >= 30} onClick={add}>{c.add}</button></div>
    {error && <p className="ob7-error" role="alert">{error}</p>}
  </SetupScreen>
}
