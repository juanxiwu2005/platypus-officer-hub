import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useLocation } from "react-router-dom"
import { useStore } from "../data/store"
import { clubDraft, type ClubDraft, type FirstEvent } from "../data/settings"
import { DEFAULT_CLUB_BUFFER_DAYS } from "../data/settingsDefaults"
import type { DemoState, StepTemplate, WorkflowBranch, WorkflowTeam } from "../data/types"
import { EVENT_STEPS } from "../engine/playbooks"
import { withOwners } from "../engine/workflow"
import type { ConstitutionDoc } from "../components/setup/ConstitutionStep"
import type { ConstitutionRead } from "../lib/constitution"
import { checksum, deleteJson, forgetConstitutionCopy, loadJson, saveJson } from "../lib/localDocs"
import { useServerSession } from "../server/session"
import { presetGroups, type SetupStart } from "./founder/setup/groups"

/** The AI's reading of the constitution while the president keeps going. Shared by every setup entry. */
export type Reading = { status: "idle" } | { status: "reading" } | { status: "ready"; read: ConstitutionRead; note: string; retry: boolean; pending: number }

/**
 * Everything the founder flow collects, in one place. Screens read and write this same draft regardless of which entry opened setup.
 */
export interface OnboardingDraft {
  club: ClubDraft                 // name, mission, goals (no longer asked since ob-6), roles, people, workspace links
  doc: ConstitutionDoc | null     // the constitution text (read in this browser)
  reading: Reading                // the AI reading it (saved only once it has finished)
  applied: boolean                // the reading has been applied to roles
  structureTouched: boolean       // the president edited roles by hand: never overwrite them
  missionTouched: boolean
  steps: StepTemplate[]           // the club's event workflow
  workflowBranches?: WorkflowBranch[]
  workflowTouched: boolean
  buffer: number                  // working days before the real deadline
  sentence: string                // the first event, in one sentence
  event: FirstEvent | null        // the prepared first event
  date: string                    // the confirmed event date
  source: string                  // where the prepared event came from (shown to the president)
  confirmed: boolean
  inviteCode: string
  skipped: string[]               // optional steps the president skipped (shown as hollow dots, never nagged)
  // ob-7 (2026-12-02): how the team started, the work groups (the organization's workflow teams) and each role's group ("" = none).
  start: SetupStart | null
  teams: WorkflowTeam[]
  roleTeams: Record<string, string>
}
/** Saved copy: everything except a reading still in progress, tagged with the tab's walkthrough it belongs to. */
type Saved = Omit<OnboardingDraft, "reading"> & { tab: string; reading?: Reading }
interface DraftValue {
  draft: OnboardingDraft
  patch: (next: Partial<OnboardingDraft>) => void
  update: (fn: (d: OnboardingDraft) => OnboardingDraft) => void
  /** A new attempt (study link, Start walkthrough, Replay, a Test button): a fresh draft, and the saved copy of the last one is gone. */
  reset: () => void
  /** The walkthrough is over (Start workspace, Keep current demo, Exit): delete the saved copy and save nothing more until the next reset. */
  clear: () => void
}
const DRAFT_ID = "onboarding-draft"                   // an older "setup-draft" record is left as it is (its importer was removed in ob-6)
const TAB_KEY = "platypus.v1.onboarding.draft"        // sessionStorage: which saved draft belongs to this tab's current walkthrough
const WEEK = 7 * 86_400_000
const SAVE_DELAY = 250
const LOAD_LIMIT = 1500                               // a browser database that never answers must not hold the walkthrough back
const DraftContext = createContext<DraftValue | null>(null)

const readTab = () => { try { return window.sessionStorage.getItem(TAB_KEY) } catch { return null } }
const writeTab = (id: string | null) => { try { if (id) window.sessionStorage.setItem(TAB_KEY, id); else window.sessionStorage.removeItem(TAB_KEY) } catch { /* storage blocked: a reload starts over */ } }
const newTab = () => { const id = crypto.randomUUID(); writeTab(id); return id }

/**
 * A new walkthrough starts with the standard rules and an empty workspace. The current president can keep their fictional profile.
 */
export function freshDraft(state: DemoState): OnboardingDraft {
  const base = clubDraft(state)
  const club: ClubDraft = { ...base, name: "", mission: "", goals: [], workspace: { calendarUrl: "", messaging: "email", driveLink: "", planningNotes: "", files: [] } }
  return {
    club, doc: null, reading: { status: "idle" }, applied: false, structureTouched: false, missionTouched: false,
    steps: withOwners(EVENT_STEPS, club.roles), workflowTouched: false,
    buffer: DEFAULT_CLUB_BUFFER_DAYS,
    sentence: "", event: null, date: "", source: "", confirmed: false,
    inviteCode: crypto.randomUUID(), skipped: [],
    start: null, teams: presetGroups(), roleTeams: {},
  }
}

/**
 * Holds the founder draft and keeps a copy in this browser (IndexedDB) so a reload, or a phone reloading the tab after switching apps, comes back
 * to the same screen with everything typed so far. Only the copy saved by this tab's current walkthrough is restored (sessionStorage says which):
 * a new attempt, another tab or a finished walkthrough never brings an old draft back. The screens are shown once the saved copy has been read,
 * so each screen starts from the restored draft.
 */
export function OnboardingDraftProvider({ children }: { children: ReactNode }) {
  const { state } = useStore()
  const session = useServerSession()
  const hosted = session !== null
  const owner = session?.email
  const draftKey = useMemo(() => !hosted ? Promise.resolve(DRAFT_ID)
    : owner ? checksum(owner.toLowerCase()).then(hash => hash ? `${DRAFT_ID}:${hash}` : null) : Promise.resolve(null), [hosted, owner])
  const stateRef = useRef(state)
  useEffect(() => { stateRef.current = state }, [state])
  const [draft, setDraft] = useState<OnboardingDraft>(() => freshDraft(state))
  // The welcome page and the doors that begin an attempt (start, test) show at once: they start fresh anyway. Every other address waits for the
  // saved copy: the flow screens, and the old addresses that only forward to one of them (src/App.tsx).
  const { pathname } = useLocation()
  const [ready, setReady] = useState(() => /^\/welcome\/?$/.test(pathname) || /^\/welcome\/(start|test\/)/.test(pathname))
  const wasReset = useRef(false)
  const latest = useRef(draft)
  const dirty = useRef(false)
  const closed = useRef(false)                         // after clear(): nothing is saved again until reset()
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null)   // the save that is waiting; clear() cancels it so it cannot bring the draft back

  useEffect(() => {
    let on = true
    const tab = readTab()
    const give = setTimeout(() => { if (on) setReady(true) }, LOAD_LIMIT)
    void draftKey.then(key => key ? loadJson<Saved>(key) : null).then(r => {
      if (!on) return
      const v = r?.value
      if (r && tab && v?.tab === tab && v.club && Date.now() - Date.parse(r.savedAt) < WEEK && !dirty.current && !wasReset.current) {
        const { tab: _tab, reading, ...rest } = v; void _tab
        setDraft(d => ({ ...d, ...rest, reading: reading?.status === "ready" ? reading : { status: "idle" } }))
      } else if (r && !dirty.current && !(Date.now() - Date.parse(r.savedAt) < WEEK)) {
        // An abandoned setup is never restored after a week, so its constitution text is not kept either.
        void draftKey.then(key => key ? deleteJson(key) : null)
      }
      setReady(true)
    })
    return () => { on = false; clearTimeout(give) }
  }, [draftKey])

  const save = useCallback(() => {
    if (pending.current) { clearTimeout(pending.current); pending.current = null }
    if (!dirty.current || closed.current) return
    const tab = readTab() ?? newTab()
    const { reading, ...rest } = latest.current
    // A reading still in progress is not kept: after a reload the shell starts it again (useResumeReading).
    void draftKey.then(key => key && !closed.current && readTab() === tab
      ? saveJson(key, { ...rest, tab, ...(reading.status === "ready" && reading.pending === 0 ? { reading } : {}) } satisfies Saved) : null)
  }, [draftKey])
  useEffect(() => {
    latest.current = draft
    if (!dirty.current || closed.current) return
    pending.current = setTimeout(save, SAVE_DELAY)
    return () => { if (pending.current) { clearTimeout(pending.current); pending.current = null } }
  }, [draft, save])
  // A phone hides the page before it may throw it away: save at once then, and when the page or the walkthrough is left.
  useEffect(() => {
    const hidden = () => { if (document.visibilityState === "hidden") save() }
    document.addEventListener("visibilitychange", hidden)
    window.addEventListener("pagehide", save)
    return () => { document.removeEventListener("visibilitychange", hidden); window.removeEventListener("pagehide", save); save() }
  }, [save])

  const update = useCallback((fn: (d: OnboardingDraft) => OnboardingDraft) => { dirty.current = true; setDraft(fn) }, [])
  const patch = useCallback((next: Partial<OnboardingDraft>) => update(d => ({ ...d, ...next })), [update])
  const clear = useCallback(() => {
    closed.current = true; dirty.current = false
    if (pending.current) { clearTimeout(pending.current); pending.current = null }
    // Forget the tab's walkthrough first: a save already on its way can then never be restored, whatever order the browser database runs in (OB-09 race).
    writeTab(null)
    void draftKey.then(key => key ? deleteJson(key) : null)
    void forgetConstitutionCopy()
  }, [draftKey])
  const reset = useCallback(() => {
    if (pending.current) { clearTimeout(pending.current); pending.current = null }
    closed.current = false; dirty.current = false; wasReset.current = true
    newTab()
    void draftKey.then(key => key ? deleteJson(key) : null)
    setDraft(freshDraft(stateRef.current))
  }, [draftKey])
  const value = useMemo(() => ({ draft, patch, update, reset, clear }), [draft, patch, update, reset, clear])
  return <DraftContext.Provider value={value}>{ready ? children : null}</DraftContext.Provider>
}
export function useOnboardingDraft() { const value = useContext(DraftContext); if (!value) throw new Error("OnboardingDraftProvider is required"); return value }
