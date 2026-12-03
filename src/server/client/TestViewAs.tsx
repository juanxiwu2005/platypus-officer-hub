import { useCallback, useEffect, useRef, useState } from "react"
import { viewAsPeople, viewerRole } from "../../components/chrome/viewAs"
import { useStore } from "../../data/store"
import { draftsAfterAction } from "../../reminders/draftLoader"
import type { ClubSync } from "./sync"

/**
 * Test-mode member switching in server mode (docs/server-migration/PLAN.md). Shown only while the server says it is allowed
 * (PLATYPUS_TEST_VIEW_AS=on and the account's seat is the club's president). Switching changes whose view this browser shows and
 * makes ClubSync send the person as `actAs`; the server then runs every change under that member's own permission rules.
 * It never sends setViewer. Reuses the demo's "View as" list and styles.
 */
const words = {
  pill: "Test · View as",
  label: "View as (testing)",
  group: "Test member switching",
  you: "you",
  note: "Testing only. Changes you make are saved as this member.",
  testing: "Testing as",
  back: "Back to me",
}

/** The member this browser is testing as (null: the own seat), following ClubSync. */
function useActingAs(sync: ClubSync): string | null {
  const [acting, setActing] = useState(sync.actingAs)
  useEffect(() => { setActing(sync.actingAs); return sync.onActing(setActing) }, [sync])
  return acting
}

/** Switch through ClubSync and, as the demo's View as does, clear reminder drafts that belonged to the previous viewer. */
function useSwitch(sync: ClubSync) {
  const { getState } = useStore()
  return useCallback((personId: string | null) => {
    const before = getState()
    if (sync.actAs(personId)) draftsAfterAction("setViewer", before, getState())
  }, [sync, getState])
}

/** The top-bar control: a small pill that opens the "View as" list. */
export function TestViewAsMenu({ sync }: { sync: ClubSync }) {
  const { state } = useStore()
  useActingAs(sync)
  const switchTo = useSwitch(sync)
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const pill = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const off = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); pill.current?.focus() } }
    document.addEventListener("mousedown", off); window.addEventListener("keydown", esc)
    return () => { document.removeEventListener("mousedown", off); window.removeEventListener("keydown", esc) }
  }, [open])
  const own = sync.ownPersonId
  if (!sync.testViewAs || !own) return null
  return <div className="menu-wrap" ref={ref}>
    <button type="button" ref={pill} className="demo-pill" aria-expanded={open} onClick={() => setOpen(!open)} data-testid="test-view-as-menu">{words.pill}</button>
    <div className="menu" hidden={!open} role="group" aria-label={words.group}>
      <label className="field-inline view-as">
        <span>{words.label}</span>
        <select value={state.viewerId} onChange={e => { switchTo(e.target.value); setOpen(false); pill.current?.focus() }} data-testid="test-view-as">
          {viewAsPeople(state).map(p =><option key={p.id} value={p.id}>{p.name || p.id} · {viewerRole(state, p)}{p.id === own ? ` (${words.you})` : ""}</option>)}
        </select>
      </label>
      <p className="small muted">{words.note}</p>
    </div>
  </div>
}

/** The line under the top bar while testing as someone else, with a one-click way back. Always visible while testing. */
export function TestingAsBanner({ sync }: { sync: ClubSync }) {
  const { state } = useStore()
  const acting = useActingAs(sync)
  const switchTo = useSwitch(sync)
  const person = acting ? state.people.find(p => p.id === acting) : undefined
  if (!person) return null
  const role = viewerRole(state, person)
  return <div className="viewing-as testing-as" data-testid="testing-as">
    <p>{words.testing} <b>{person.name || person.id}</b>{role ? ` · ${role}` : ""}</p>
    <button type="button" className="btn small" data-testid="test-back-to-me" onClick={() => switchTo(null)}>{words.back}</button>
  </div>
}
