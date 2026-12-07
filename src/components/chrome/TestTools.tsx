import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react"
import { NavLink } from "react-router-dom"
import { useStore, useViewer, type TestToolRequest } from "../../data/store"
import { getHealth, type Health } from "../../lib/api"
import { addDays, daysBetween, fmtLong } from "../../lib/dates"
import { currentTask, routeOf, STUDY_TASKS, taskMarks } from "../../lib/uiLog"
import { useServerSession } from "../../server/session"
import { useBts } from "../Bts"
import { Avatar } from "../ui"
import { Switch } from "../ui/Switch"
import { useViewAs } from "./useViewAs"
import { viewAsPeople, viewerRole } from "./viewAs"

const WorkspaceRecovery = lazy(() => import("./WorkspaceRecovery"))

/** The furthest "Move clock" goes in one step, in days (the server's MAX_CLOCK_DAYS). */
const CLOCK_MAX_DAYS = 366

type Club = "reset" | "fresh"
type Confirming = Club | { clock: string } | null

const words = {
  pill: "Test",
  title: "Test tools",
  close: "Close test tools",
  demoNote: "Fictional club and example data.",
  serverNote: "Preview builds only.",
  viewAs: "View as",
  you: "You",
  openSeat: "Open seat",
  data: "Club data",
  clock: "Clock",
  cancel: "Cancel",
  moveTo: "Move clock to",
  move: "Move",
  moveGo: "Move clock",
  quick: "Demo clock",
  clubDate: "Club date:",
  laterDate: "Pick a date after the club date, at most a year ahead.",
  working: "Working…",
}

/** The club data tools: what each row says, its button, and the confirm step. Demo and server words differ where the effect does. */
const CLUB_TOOLS: Record<Club, { label: string; button: string; go: string; demo: { hint: string; ask: string }; server: { hint: string; ask: string } }> = {
  reset: {
    label: "Reset demo data", button: "Reset", go: "Reset",
    demo: { hint: "Back to the fictional sample club.", ask: "Reset the demo? This clears every task, note and reminder." },
    server: { hint: "Sample events, tasks and contacts. People and accounts stay.", ask: "Reset to the sample data? A backup is saved first." },
  },
  fresh: {
    label: "Start fresh club", button: "Empty", go: "Empty club",
    demo: { hint: "Empty events, tasks and contacts. People stay.", ask: "Remove all events, tasks and contacts?" },
    server: { hint: "Empty events, tasks and contacts. People and accounts stay.", ask: "Remove all events, tasks and contacts? A backup is saved first." },
  },
}
const TEST_ID: Record<Club, string> = { reset: "reset-demo", fresh: "fresh-club" }
const NOTICE = { reset: "Demo data reset", fresh: "Club started fresh" } as const

/**
 * The Test pill at the top right of every page (DECISIONS.md §10, REVIEW.md §5). It replaces the browser demo's Demo menu, with all of
 * its controls, and server mode's "Test · View as" pill. It opens a small dialog with View as (one click switches), Reset demo data,
 * Start fresh club and Move clock, each club change behind a confirm step. In server mode it shows only what the server allows
 * (ClubSnapshot.testViewAs and testTools) and is absent when neither is allowed.
 */
export function TestTools({ onNotice }: { onNotice: (message: string) => void }) {
  const server = useServerSession()
  const demo = !server
  const bridge = server?.test
  const { state, dispatch, testTool, getLog, logUi } = useStore()
  const { canNudge } = useViewer()
  const viewAs = useViewAs()
  const [open, setOpen] = useState(false)
  const [confirming, setConfirming] = useState<Confirming>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [clockDate, setClockDate] = useState("")
  const wrap = useRef<HTMLDivElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  const pill = useRef<HTMLButtonElement>(null)
  // Where focus goes when a confirm step is cancelled: the button that asked for it.
  const returnTo = useRef<string | null>(null)
  // Study task markers (Phase 3, `ui.task`): which task is running comes from the log itself, so a reload keeps it.
  const [task, setTask] = useState(() => currentTask(getLog())?.task ?? null)
  const [health, setHealth] = useState<Health | null>(null)
  const bts = useBts()
  useEffect(() => { if (demo) void getHealth().then(setHealth) }, [demo])

  const close = useCallback((refocus: boolean) => {
    setOpen(false); setConfirming(null); setError(""); returnTo.current = null
    if (refocus) pill.current?.focus()
  }, [])
  const show = () => { setConfirming(null); setError(""); setClockDate(addDays(state.today, 7)); setOpen(true) }

  // Focus moves into the dialog when it opens (to whose view this is), to Cancel in a confirm step, and back to the asking button after.
  useEffect(() => {
    if (!open) return
    const el = pop.current
    if (!el) return
    const back = returnTo.current && !confirming ? el.querySelector<HTMLElement>(`[data-testid="${returnTo.current}"]`) : null
    if (!confirming) returnTo.current = null
    const target = back ?? el.querySelector<HTMLElement>("[data-test-cancel]") ?? el.querySelector<HTMLElement>("[aria-pressed=true]") ?? el.querySelector<HTMLElement>("button, input")
    target?.focus()
  }, [open, confirming])

  useEffect(() => {
    if (!open) return
    const down = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node)) close(false) }
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return
      if (confirming) setConfirming(null)
      else close(true)
    }
    document.addEventListener("mousedown", down); window.addEventListener("keydown", key)
    return () => { document.removeEventListener("mousedown", down); window.removeEventListener("keydown", key) }
  }, [open, confirming, close])

  const clubTools = demo || bridge?.testTools === true
  if (!demo && !viewAs.allowed && !clubTools) return null
  // In the browser demo, starting fresh and moving the clock need a club lead, as the clock always has; server mode runs them as your own seat.
  const lead = !demo || canNudge

  const done = () => close(true)
  const switchView = async (personId: string | null) => {
    setError("")
    const outcome = viewAs.switchTo(personId)
    if (outcome instanceof Promise) setBusy(true)
    const result = outcome instanceof Promise ? await outcome : outcome
    setBusy(false)
    if (result.ok) done()
    else setError(result.message)
  }
  const mark = (start: number | null) => {
    taskMarks(getLog(), start, Date.now(), routeOf(window.location.hash).path).forEach(logUi)
    setTask(currentTask(getLog())?.task ?? null)
    done()
  }
  const ask = (next: Confirming, from: string) => { returnTo.current = from; setError(""); setConfirming(next) }
  const run = async (request: TestToolRequest) => {
    setBusy(true); setError("")
    const result = await testTool(request)
    setBusy(false)
    if (!result.ok) { setConfirming(null); setError(result.message); return }
    if (request.kind !== "clock") {
      try { window.localStorage.removeItem("platypus.v1.chat") } catch { /* storage unavailable */ }
      window.dispatchEvent(new Event("platypus:reset"))
    }
    close(true)
    onNotice(request.kind === "clock" ? `Club date moved to ${fmtLong(request.date)}` : NOTICE[request.kind])
  }
  const askClock = () => {
    const days = /^\d{4}-\d{2}-\d{2}$/.test(clockDate) ? daysBetween(state.today, clockDate) : 0
    if (days < 1 || days > CLOCK_MAX_DAYS) { setError(words.laterDate); return }
    ask({ clock: clockDate }, "clock-move")
  }
  const openSeats = state.roles.filter(r => !r.holderId)
  const aiNote = health?.configured ? `AI answers come live from ${health.provider}${health.model ? ` (${health.model})` : ""}.` : "AI answers are simulated."

  return <div className="menu-wrap test-tools" ref={wrap}>
    <button type="button" ref={pill} className={`demo-pill test-pill${viewAs.me && viewAs.current !== viewAs.me ? " on" : ""}`} aria-haspopup="dialog" aria-expanded={open} aria-controls="test-tools-pop"
      onClick={() => (open ? close(true) : show())} data-testid="test-tools">
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 2h4M6.75 2v4.2L3.2 12.4A1.1 1.1 0 004.15 14h7.7a1.1 1.1 0 00.95-1.6L9.25 6.2V2M4.9 10h6.2" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" /></svg>
      {words.pill} · <span data-testid="demo-date">{fmtLong(state.today)}</span>{demo && task !== null && <span className="demo-task" data-testid="demo-task"> · Task {task}</span>}
    </button>
    <div className="menu test-pop" id="test-tools-pop" ref={pop} role="dialog" aria-labelledby="test-tools-title" hidden={!open}>
      <div className="test-head">
        <div>
          <p className="test-title" id="test-tools-title">{words.title}</p>
          <p className="small muted" data-testid="ai-status">{demo ? `${words.demoNote} ${aiNote} Nothing is sent from this page.` : words.serverNote}</p>
        </div>
        <button type="button" className="btn btn-quiet icon-btn" aria-label={words.close} onClick={done} data-testid="test-close">
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5.5 5.5l9 9M14.5 5.5l-9 9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
        </button>
      </div>
      {demo && <p className="more-org">{state.org.name}</p>}

      {viewAs.allowed && <section className="test-sec" aria-labelledby="test-view-as-h">
        <p className="test-h" id="test-view-as-h">{words.viewAs}</p>
        <div className="test-seats" role="group" aria-labelledby="test-view-as-h" data-testid="view-as">
          {viewAsPeople(state).map(p => {
            const role = viewerRole(state, p)
            // The seat's name comes from what it shows (name, "You", role), so the spoken name always matches the visible text.
            return <button key={p.id} type="button" className="test-seat" aria-pressed={p.id === viewAs.current} data-seat={`${p.name || p.id}${role ? ` · ${role}` : ""}`} data-testid={`view-as-${p.id}`}
              disabled={busy} onClick={() => void switchView(p.id === viewAs.me ? null : p.id)}>
              <span aria-hidden="true"><Avatar name={p.name || p.id} size="sm" /></span>
              <span className="test-seat-text"><span className="test-seat-name">{p.name || p.id}{p.id === viewAs.me && <>{" "}<span className="pill sm test-you">{words.you}</span></>}</span>{" "}<span className="small muted">{role}</span></span>
            </button>
          })}
          {openSeats.map(r => <div key={r.id} className="test-seat open" data-testid={`open-seat-${r.id}`}>
            <span aria-hidden="true"><Avatar name={null} size="sm" /></span>
            <span className="test-seat-text"><span className="test-seat-name">{words.openSeat}</span><span className="small muted">{r.displayName}</span></span>
          </div>)}
        </div>
      </section>}

      {demo && <Switch label="AI features" checked={state.aiEnabled}
        onChange={enabled => { dispatch({ type: "setAi", enabled }); done() }} />}

      {clubTools && <section className="test-sec" aria-labelledby="test-data-h">
        <p className="test-h" id="test-data-h">{words.data}</p>
        {(["reset", "fresh"] as const).filter(k => k === "reset" || lead).map(k => {
          const tool = CLUB_TOOLS[k], copy = demo ? tool.demo : tool.server
          return confirming === k
            ? <div key={k} className="test-act test-confirm" role="group" aria-label={`Confirm ${tool.label.toLowerCase()}`}>
              <p className="small">{copy.ask}</p>
              <div className="menu-row">
                <button type="button" className="btn small" data-test-cancel data-testid="test-cancel" disabled={busy} onClick={() => setConfirming(null)}>{words.cancel}</button>
                <button type="button" className="btn small btn-primary" data-testid={`${TEST_ID[k]}-confirm`} disabled={busy} onClick={() => void run({ kind: k })}>{busy ? words.working : tool.go}</button>
              </div>
            </div>
            : <div key={k} className="test-act">
              <div><p className="test-act-label">{tool.label}</p><p className="small muted">{copy.hint}</p></div>
              <button type="button" className="btn small" data-testid={TEST_ID[k]} disabled={busy} onClick={() => ask(k, TEST_ID[k])}>{tool.button}</button>
            </div>
        })}
      </section>}

      {clubTools && lead && <section className="test-sec" aria-labelledby="test-clock-h">
        <p className="test-h" id="test-clock-h">{words.clock}</p>
        {confirming && typeof confirming === "object"
          ? <div className="test-act test-confirm" role="group" aria-label="Confirm move clock">
            <p className="small">Move the club date to <b>{fmtLong(confirming.clock)}</b>? Reminders and late tasks act as if it were that day.</p>
            <div className="menu-row">
              <button type="button" className="btn small" data-test-cancel data-testid="test-cancel" disabled={busy} onClick={() => setConfirming(null)}>{words.cancel}</button>
              <button type="button" className="btn small btn-primary" data-testid="clock-move-confirm" disabled={busy} onClick={() => void run({ kind: "clock", date: confirming.clock })}>{busy ? words.working : words.moveGo}</button>
            </div>
          </div>
          : <div className="test-act test-clock">
            <label className="field-inline test-date"><span>{words.moveTo}</span>
              <input type="date" value={clockDate} min={addDays(state.today, 1)} max={addDays(state.today, CLOCK_MAX_DAYS)} onChange={e => setClockDate(e.target.value)} data-testid="clock-date" />
            </label>
            <button type="button" className="btn small" data-testid="clock-move" disabled={busy} onClick={askClock}>{words.move}</button>
          </div>}
        <p className="small muted" data-testid="club-date">{words.clubDate} {fmtLong(state.today)}</p>
        {demo && !confirming && <div className="menu-row"><span className="small">{words.quick}</span>{[1, 3, 10].map(days => <button key={days} type="button" className="btn small" data-testid={`clock-${days}`} onClick={() => dispatch({ type: "advanceClock", days })}>+{days} day{days > 1 ? "s" : ""}</button>)}</div>}
      </section>}

      {error && <p className="small test-error" role="alert" data-testid="test-error">{error}</p>}

      {demo && <>
        {/* Each press writes its own "ui.task" entry, so the page listener skips these buttons (data-ui-log="skip"). */}
        <div className="menu-row study-tasks" role="group" aria-label="Study tasks" data-ui-log="skip" data-testid="study-tasks">
          <span className="small">Study task</span>
          {STUDY_TASKS.map(n => <button key={n} type="button" className="btn small" aria-label={`Start task ${n}`} aria-pressed={task === n} data-testid={`task-start-${n}`} onClick={() => mark(n)}>{n}</button>)}
          <button type="button" className="btn small" aria-label="Task done" disabled={task === null} data-testid="task-done" onClick={() => mark(null)}>Done</button>
        </div>
        {canNudge && <div className="menu-row" role="group" aria-label="Onboarding">
          <NavLink className="btn small" to="/welcome/start" onClick={() => close(false)}>Replay walkthrough</NavLink>
          <NavLink className="btn small" to="/welcome/test/president" data-testid="test-onboarding-president" onClick={() => close(false)}>Test Onboarding Page President</NavLink>
          <NavLink className="btn small" to="/welcome/test/invite" data-testid="test-onboarding-invite" onClick={() => close(false)}>Test Onboarding Page Invite</NavLink>
        </div>}
        {open && canNudge && <Suspense fallback={null}><WorkspaceRecovery done={done} /></Suspense>}
        <div className="menu-row">
          <Switch label="Behind the scenes" checked={bts.on} onChange={bts.setOn} testId="bts-toggle" />
        </div>
      </>}
    </div>
  </div>
}
