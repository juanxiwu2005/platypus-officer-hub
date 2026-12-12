import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react"
import { useStore, workspaceHasWork } from "../../data/store"
import { useServerSession } from "../../server/session"
import type { Person, Role } from "../../data/types"
import { TEAM_TONES } from "../../engine/teamOrgChart"
import { onboardingCopy } from "../copy"
import { useOnboardingDraft, type OnboardingDraft } from "../draft"
import { useFlow } from "../engine/useFlow"
import { recordSetup } from "../record"
import { nextRoleId } from "./setup/chart"
import { addRoleUnder, groupOf, groupsError, sampleNames } from "./setup/groups"
import { moveForward, SetupScreen } from "./setup/Screen"
import { SetupChart } from "./setup/SetupChart"
import { finishSetup } from "./team/finish"
import { applyReading, bossChoices, removeRole, renameRole, setPersonName, setReportsTo, validateTeam } from "./team/rows"

const c = onboardingCopy.founder.team

/**
 * Founder screen 5 (ob-7, design A option 1, Juanxi 2026-12-02): who does what, edited on the organization chart itself. Pressing a card
 * opens that one role beside the chart (below it on a phone): its title, the officer's name, who it reports to and its work group. Only
 * that role's fields are on screen. "+ Role under …" adds a card below the chosen one in the same group, so reporting lines mostly set
 * themselves; Enter or Next role walks the chart, so a president can type every name in a row. Emails, phones and ASU IDs are never
 * asked: officers add their own. Continue creates the club with completeSetup, as Start workspace did, with its work groups and
 * reminders sent automatically (Juanxi, 2026-12-02); the first event comes later, in the tour.
 */
export function Team() {
  const { state, getState, tryDispatch, confirmDispatch, exportData } = useStore()
  const { draft, update, clear } = useOnboardingDraft()
  const flow = useFlow()
  const { roles, people } = draft.club
  const [picked, setPicked] = useState<string | null>(null)
  const [focus, setFocus] = useState<{ id: string; field: "title" | "person" } | null>(null)
  const [saveError, setSaveError] = useState("")
  const [confirming, setConfirming] = useState(false)
  const [draftsFound, setDraftsFound] = useState(false)
  const [saving, setSaving] = useState(false)
  const started = useRef(false)
  const mounted = useRef(false)
  const confirmation = useRef<HTMLParagraphElement>(null)
  // On the server an account has no demo workspace to replace or back up (docs/server-migration/PLAN.md).
  const server = useServerSession() !== null
  const replaces = useMemo(() => !server && (workspaceHasWork(state) || draftsFound), [server, state, draftsFound])
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  useEffect(() => { if (confirming) confirmation.current?.focus() }, [confirming])
  const editor = useRef<HTMLElement>(null)
  const firstOpen = roles.find(r => r.fn !== "president" && !people.some(p => p.id === r.holderId && p.name.trim()))
  const selectedId = roles.some(r => r.id === picked) ? picked! : (firstOpen ?? roles[0])?.id ?? null
  const selected = roles.find(r => r.id === selectedId) ?? null
  useEffect(() => {
    if (!focus) return
    const el = document.querySelector<HTMLInputElement>(`[data-setup-field="${focus.field}"]`) ?? document.querySelector<HTMLInputElement>(`[data-setup-field="title"]`)
    el?.focus({ preventScroll: true })
    if (focus.field === "title") el?.select()
    // On a phone the editor sits under the chart: bring it into view when a card is pressed.
    if (editor.current && window.matchMedia?.("(max-width: 760px)").matches) editor.current.scrollIntoView({ block: "nearest" })
    setFocus(null)
  }, [focus])
  if (!flow) return null

  const edit = (fn: (d: OnboardingDraft) => OnboardingDraft) => { if (started.current) return; setSaveError(""); update(d => ({ ...fn(d), structureTouched: true })) }
  const editClub = (fn: (club: { roles: Role[]; people: Person[] }) => { roles: Role[]; people: Person[] }) => edit(d => ({ ...d, club: { ...d.club, ...fn(d.club) } }))
  const pick = (id: string, field: "title" | "person" = "person") => { setPicked(id); setFocus({ id, field }) }
  const nameOf = (role: Role) => people.find(p => p.id === role.holderId)?.name ?? ""
  const next = () => { if (!selected) return; const id = nextRoleId(roles, selected.id); if (id) pick(id) }
  const enterNext = (e: KeyboardEvent) => { if (e.key === "Enter") { e.preventDefault(); next() } }
  const addUnder = (parent: Role | null) => {
    const made = addRoleUnder(roles, parent?.id ?? null)
    if (!made) return
    const group = parent ? groupOf(draft.teams, draft.roleTeams, parent) : ""
    edit(d => ({ ...d, club: { ...d.club, roles: made.roles }, roleTeams: { ...d.roleTeams, [made.id]: group } }))
    pick(made.id, "title")
  }
  const remove = (role: Role) => {
    edit(d => { const { [role.id]: _gone, ...rest } = d.roleTeams; void _gone; return { ...d, club: { ...d.club, ...removeRole(d.club.roles, d.club.people, role.id) }, roleTeams: rest } })
    if (role.reportsToId) pick(role.reportsToId)
  }

  // A constitution reading that arrives after the president edited the chart is not applied on its own: offer it instead (as up to ob-6).
  const reading = draft.reading
  const useSuggestions = () => {
    if (started.current || reading.status !== "ready") return
    const read = reading.read
    setSaveError(""); setPicked(null)
    update(d => ({ ...d, applied: true, structureTouched: false, roleTeams: {}, club: applyReading(d.club, read, d.missionTouched) }))
  }

  const checked = validateTeam(draft.club)
  const problem = checked.error ?? groupsError(draft.teams)
  const start = async (confirmed: boolean) => {
    if (started.current) return
    if (checked.error) { setSaveError(checked.error); return }
    if (replaces && !confirmed) { setSaveError(""); setConfirming(true); return }
    const plan = finishSetup(draft, checked)
    if (!plan.ok) { setSaveError(plan.problem); return }
    const current = getState()
    started.current = true
    setSaving(true)
    setSaveError("")
    try {
      if (!server) {
        const { archiveWorkspace, backUpWorkspace } = await import("../../data/workspaceRecovery")
        const archive = await archiveWorkspace(current)
        if (!mounted.current) return
        if (!confirmed && archive.taskDrafts.length) {
          setDraftsFound(true)
          setConfirming(true)
          return
        }
        if (confirmed) await backUpWorkspace(archive)
        if (!mounted.current) return
      }
      const create = { type: "completeSetup" as const, draft: plan.club, event: null, date: "", inviteCode: draft.inviteCode, reminderMode: "auto_email" as const, teams: plan.teams }
      if (current !== getState() || !(server ? await confirmDispatch(create) : tryDispatch(create))) {
        setSaveError(c.saveFailed)
        return
      }
      recordSetup("start-workspace")
      moveForward(flow)
      clear()
    } catch {
      if (mounted.current) setSaveError(c.backupFailed)
    } finally {
      started.current = false
      if (mounted.current) setSaving(false)
    }
  }
  const keep = replaces ? <button type="button" className="btn btn-quiet" onClick={() => { recordSetup("keep-demo"); flow.exit() }}>{c.keep}</button> : null

  return <SetupScreen id="ob-team" title={c.title} wide canNext={!problem && !saving && !confirming} onNext={() => { void start(false) }} footer={keep}>
    {reading.status === "reading" && <p className="notice ai-note" role="status"><span className="spin" aria-hidden="true" />{onboardingCopy.founder.constitution.reading}</p>}
    {reading.status === "ready" && !draft.applied && <p className="notice ai-note" role="status">{c.suggested}<button type="button" className="btn small" onClick={useSuggestions}>{c.use}</button></p>}
    <div className="ob7-team">
      <div className="ob7-panel">
        <SetupChart roles={roles} people={people} teams={draft.teams} roleTeams={draft.roleTeams} selected={selectedId} onSelect={id => pick(id)} />
        <div className="ob7-legend" aria-hidden="true">{draft.teams.map((t, i) => <span key={t.id} className={`wfx-tone-${i % TEAM_TONES}`}>{t.name} · {roles.filter(r => groupOf(draft.teams, draft.roleTeams, r) === t.id).length}</span>)}</div>
        <div className="ob7-row">
          <button type="button" className="btn small" onClick={() => addUnder(null)}>{c.add}</button>
          {!server && <button type="button" className="btn btn-quiet small" onClick={() => editClub(club => sampleNames(club.roles, club.people))}>{c.sample}</button>}
        </div>
      </div>
      {selected && <aside ref={editor} key={selected.id} className="ob7-editor" aria-label={c.editing}>
        <h2>{selected.displayName.trim() || c.newRole}</h2>
        <label className="ob7-label">{c.role}
          <input data-setup-field="title" value={selected.displayName} maxLength={60} onKeyDown={enterNext}
            onChange={e => editClub(club => ({ ...club, roles: renameRole(club.roles, selected.id, e.target.value) }))} />
        </label>
        <label className="ob7-label">{selected.fn === "president" ? c.you : c.officer}
          <input data-setup-field="person" value={nameOf(selected)} maxLength={80} placeholder={c.example} autoComplete="off" onKeyDown={enterNext}
            onChange={e => editClub(club => setPersonName(club.roles, club.people, selected.id, e.target.value))} />
        </label>
        {selected.fn !== "president" && <label className="ob7-label">{c.reportsTo}
          <select value={selected.reportsToId ?? ""} onChange={e => editClub(club => ({ ...club, roles: setReportsTo(club.roles, selected.id, e.target.value || null) }))}>
            <option value="">{c.nobody}</option>
            {bossChoices(roles, selected.id).map(x => <option key={x.id} value={x.id}>{x.displayName}</option>)}
          </select>
        </label>}
        {selected.fn !== "advisor" && <div className="ob7-label" role="group" aria-label={c.group}>{c.group}
          <div className="ob7-chips">{draft.teams.map((t, i) => {
            const on = groupOf(draft.teams, draft.roleTeams, selected) === t.id
            return <button key={t.id} type="button" className={`ob7-chip wfx-tone-${i % TEAM_TONES}`} aria-pressed={on} onClick={() => edit(d => ({ ...d, roleTeams: { ...d.roleTeams, [selected.id]: t.id } }))}>{t.name}</button>
          })}</div>
        </div>}
        <div className="ob7-editor-acts">
          <button type="button" className="btn small" onClick={() => addUnder(selected)}>{c.addUnder.replace("{role}", selected.displayName.trim() || c.newRole)}</button>
          {selected.fn !== "president" && <button type="button" className="btn btn-quiet small" onClick={() => remove(selected)}>{c.remove}</button>}
          <button type="button" className="btn btn-primary small" onClick={next}>{c.nextRole} →</button>
        </div>
      </aside>}
    </div>
    {replaces && <p className="ob7-warn" data-testid="replace-warning">{c.replaceWarning}</p>}
    {confirming && <div className="stack">
      <p ref={confirmation} tabIndex={-1}>{c.confirmReplace}</p>
      <div className="action-row">
        <button type="button" className="btn" onClick={exportData}>{c.exportData}</button>
        <button type="button" className="btn btn-primary" disabled={saving || !!problem} onClick={() => { void start(true) }}>{c.replace}</button>
      </div>
    </div>}
    {saving && <p className="small muted" role="status">{c.checkingBackup}</p>}
    {(saveError || problem) && <p className="ob7-error" role="alert">{saveError || problem}</p>}
  </SetupScreen>
}
