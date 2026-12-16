import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { useLocation, useNavigate } from "react-router-dom"
import { Icons, Logo } from "../icons"
import { isolateDialog, trapTabKey } from "../../lib/focus"
import { prefersReducedMotion, tokenMs } from "../../lib/motion"
import { TOUR_SLIDES, type TourArt } from "./tourSlides"
import { OPEN_TOUR_EVENT, hasSeenTour, markTourSeen, shouldAutoOpenTour, tourRequested } from "./tourState"

/** The build mode ("test" under vitest). import.meta.env is not typed in this project, as in src/server/session.ts. */
const buildMode = (): string | undefined => (import.meta as unknown as { env?: { MODE?: string } }).env?.MODE

const isTextField = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))

/** A link may carry `tour=1` before the `#`; once the tour closes it is taken out, so a reload does not open it again. */
function stripWindowTourParam() {
  if (!tourRequested(window.location.search)) return
  const params = new URLSearchParams(window.location.search)
  params.delete("tour")
  const query = params.toString()
  try {
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`)
  } catch { /* history unavailable: the tour was still marked seen */ }
}

const line = (d: string) => <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>
const CLOSE_ICON = line("M6 6l12 12M18 6L6 18")
const ARROW_ICON = line("M5 12h14M13 6l6 6-6 6")
const SPARK_ICON = line("M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.7 1.8 1.8.7-1.8.7L19 21l-.7-1.8-1.8-.7 1.8-.7z")
const CHAT_ICON = <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 5.5A2.5 2.5 0 016.5 3h7A2.5 2.5 0 0116 5.5v5a2.5 2.5 0 01-2.5 2.5H9l-3.5 3v-3A2.5 2.5 0 014 10.5z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /></svg>
const KEY_ICON = line("M14.5 4a5.5 5.5 0 11-4.9 8L4 17.6V20h2.4v-2h2v-2h2l1.2-1.2A5.5 5.5 0 0114.5 4zM16 8v.01")

/**
 * The product tour: a modal of ten short slides that introduces every part
 * of Platypus, each with a small looping illustration of that page. It opens by itself on a person's first visit (once per
 * browser), from the "Take the tour" button (`presses`) or OPEN_TOUR_EVENT, and from a link with `?tour=1`. Any way of closing marks it seen.
 * It is portalled to <body>, outside <main>, so its words never count toward a page's word budget.
 */
/**
 * `presses`: how many times "Take the tour" was pressed (TourButton). TourButton loads this file only when the tour is wanted,
 * so the press that loaded it opens it at once, and each later press opens it again from the first slide.
 */
export function FeatureTour({ presses = 0 }: { presses?: number } = {}) {
  const location = useLocation()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [index, setIndex] = useState(0)
  const [dir, setDir] = useState<"open" | "next" | "back">("open")
  const dialog = useRef<HTMLDivElement>(null)
  const nextButton = useRef<HTMLButtonElement>(null)
  const opener = useRef<HTMLElement | null>(null)
  const firstRun = useRef(true)
  const titleId = useId()
  const total = TOUR_SLIDES.length
  const last = index === total - 1

  const start = useCallback(() => { setIndex(0); setDir("open"); setOpen(true) }, [])

  // On mount: a link that asks for the tour (before or after the #), else a first visit. Later, only the router's own search
  // counts, so a navigation to `?tour=1` opens it too.
  useEffect(() => {
    const mount = firstRun.current
    firstRun.current = false
    if (mount ? tourRequested(window.location.search, location.search) : tourRequested(location.search)) { start(); return }
    if (mount && shouldAutoOpenTour({ seen: hasSeenTour(), webdriver: navigator.webdriver === true, mode: buildMode() })) start()
  }, [location.search, start])

  useEffect(() => { if (presses) start() }, [presses, start])

  useEffect(() => {
    const onOpen = () => start()
    window.addEventListener(OPEN_TOUR_EVENT, onOpen)
    return () => window.removeEventListener(OPEN_TOUR_EVENT, onOpen)
  }, [start])

  const close = useCallback((to?: string) => {
    markTourSeen()
    setOpen(false)
    const requested = tourRequested(location.search)
    stripWindowTourParam()
    if (to) navigate(to, requested ? { replace: true } : undefined)
    else if (requested) {
      const params = new URLSearchParams(location.search)
      params.delete("tour")
      const query = params.toString()
      navigate({ pathname: location.pathname, search: query ? `?${query}` : "" }, { replace: true })
    }
  }, [location.pathname, location.search, navigate])

  const go = useCallback((to: number) => {
    if (to < 0 || to >= total || to === index) return
    setDir(to > index ? "next" : "back")
    setIndex(to)
  }, [index, total])

  // Focus moves into the dialog, the rest of the page is switched off, and focus goes back where it was on close.
  useLayoutEffect(() => {
    if (!open) return
    const el = dialog.current
    const layer = el?.parentElement
    if (!el || !layer) return
    // Focus already inside the tour (a second run of this effect) keeps the opener found the first time.
    const active = document.activeElement
    if (!(active && layer.contains(active))) opener.current = active instanceof HTMLElement && active !== document.body ? active : null
    const restore = isolateDialog(layer)
    el.focus()
    return () => {
      restore()
      const back = opener.current
      if (back?.isConnected) back.focus()
    }
  }, [open])

  // A slide change can remove or disable the focused control (Back on the first slide, Skip on the last): focus goes to Next.
  useLayoutEffect(() => {
    const el = dialog.current
    if (!open || !el) return
    const active = document.activeElement
    if (!el.contains(active) || (active instanceof HTMLButtonElement && active.disabled)) (nextButton.current ?? el).focus()
  }, [index, open])

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      const el = dialog.current
      if (!el) return
      if (event.key === "Tab") { trapTabKey(event, el); return }
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); return }
      if ((event.key !== "ArrowRight" && event.key !== "ArrowLeft") || event.altKey || event.ctrlKey || event.metaKey || isTextField(event.target)) return
      event.preventDefault()
      go(index + (event.key === "ArrowRight" ? 1 : -1))
    }
    document.addEventListener("keydown", onKey, true)
    return () => document.removeEventListener("keydown", onKey, true)
  }, [open, close, go, index])

  if (!open) return null
  const slide = TOUR_SLIDES[index]

  return createPortal(<div className="tour-layer">
    <div className="tour-scrim" />
    <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby={titleId} data-testid="feature-tour" data-step={index} className="tour" tabIndex={-1}>
      <button type="button" className="btn btn-quiet icon-btn tour-close" aria-label="Close tour" data-testid="tour-close" onClick={() => close()}>{CLOSE_ICON}</button>
      <div key={index} className="tour-slide" data-testid="tour-slide" data-slide={slide.id} data-dir={dir}>
        <div className="tour-art" data-art={slide.id} data-testid="tour-art" aria-hidden="true"><Art art={slide.id} /></div>
        <div className="tour-copy">
          <h2 id={titleId} className="tour-title">{slide.title}</h2>
          <p className="tour-body">{slide.body}</p>
          <ul className="tour-points">{slide.points.map(point => <li key={point}>{point}</li>)}</ul>
          {slide.path && <button type="button" className="btn btn-quiet tour-open" data-testid="tour-open-page" onClick={() => close(slide.path)}>
            {slide.pathLabel ?? "Open this page"}{ARROW_ICON}
          </button>}
        </div>
      </div>
      <div className="tour-foot">
        <div className="tour-steps">
          <div className="tour-dots">
            {TOUR_SLIDES.map((s, i) => <button key={s.id} type="button" className="tour-dot" data-testid={`tour-dot-${s.id}`} aria-label={`Go to ${s.title}`}
              aria-current={i === index ? "step" : undefined} data-past={i < index ? "true" : undefined} onClick={() => go(i)} />)}
          </div>
          <p className="tour-progress" data-testid="tour-progress" aria-live="polite">{`${index + 1} of ${total}`}</p>
        </div>
        <div className="tour-actions">
          {!last && <button type="button" className="btn btn-quiet tour-skip" data-testid="tour-skip" onClick={() => close()}>Skip tour</button>}
          <span className="tour-nav ctl-row">
            <button type="button" className="btn" data-testid="tour-back" disabled={index === 0} onClick={() => go(index - 1)}>Back</button>
            <button ref={nextButton} type="button" className="btn btn-primary" data-testid="tour-next" onClick={() => (last ? close() : go(index + 1))}>{last ? "Get started" : "Next"}</button>
          </span>
        </div>
      </div>
    </div>
  </div>, document.body)
}

// ---- Illustrations ---------------------------------------------------------------------------------------------------
// Each is a tiny, decorative mock of its page. A sequence (tiles popping in, a line drawing stop by stop) is a step counter
// that advances on a timer; CSS moves things between steps with transform and opacity only. With Reduce Motion the counter
// never runs: the picture holds one finished frame (`still`), and the CSS switches its few continuous loops off.

/** The current frame of a looping illustration, 0 to frames - 1; with Reduce Motion always `still`. */
function useLoop(frames: number, still: number): number {
  const [step, setStep] = useState(() => (prefersReducedMotion() ? still : 1))
  useEffect(() => {
    if (prefersReducedMotion()) { setStep(still); return }
    const every = tokenMs("--dur-slow", 320) * 2.5
    const timer = window.setInterval(() => setStep(s => (s + 1) % frames), every)
    return () => window.clearInterval(timer)
  }, [frames, still])
  return step
}

const on = (shown: boolean) => (shown ? " is-on" : "")

function Art({ art }: { art: TourArt }) {
  switch (art) {
    case "welcome": return <BrandArt />
    case "reminders": return <RemindersArt />
    case "events": return <EventsArt />
    case "tasks": return <TasksArt />
    case "team": return <TeamArt />
    case "playbook": return <PlaybookArt />
    case "handoff": return <HandoffArt />
    case "ask": return <AskArt />
    case "settings": return <SettingsArt />
    case "done": return <BrandArt done />
  }
}

type Tone = "gray" | "blue" | "orange" | "purple" | "red" | "green" | "amber"
const CONFETTI: { x: number; y: number; tone: Tone }[] = [
  { x: -104, y: -40, tone: "blue" }, { x: 98, y: -48, tone: "orange" }, { x: -128, y: 20, tone: "purple" }, { x: 122, y: 16, tone: "green" },
  { x: -66, y: 58, tone: "red" }, { x: 70, y: 60, tone: "gray" }, { x: -20, y: -74, tone: "green" }, { x: 30, y: 74, tone: "blue" },
]
const ORBIT: { icon: "reminders" | "events" | "team" | "playbook"; x: number; y: number; tone: Tone }[] = [
  { icon: "reminders", x: -96, y: -34, tone: "red" }, { icon: "events", x: 96, y: -34, tone: "blue" },
  { icon: "team", x: -84, y: 42, tone: "green" }, { icon: "playbook", x: 84, y: 42, tone: "purple" },
]

/** Welcome and the last slide: the brand mark bobbing, with a few status-coloured dots drifting out (and a check at the end). */
function BrandArt({ done }: { done?: boolean }) {
  return <div className={`ta-brand${done ? " is-done" : ""}`}>
    <span className="ta-halo" />
    {CONFETTI.map((c, i) => <i key={`${c.x}:${c.y}`} className={`ta-confetti ta-tone-${c.tone}`} style={{ "--i": i, "--dx": `${c.x}px`, "--dy": `${c.y}px` } as CSSProperties} />)}
    {!done && ORBIT.map((o, i) => <span key={o.icon} className={`ta-orbit ta-tone-${o.tone}`} style={{ "--i": i, "--ox": `${o.x}px`, "--oy": `${o.y}px` } as CSSProperties}><span className="ta-orbit-in">{Icons[o.icon]}</span></span>)}
    <span className="ta-logo"><Logo />{done && <span className="ta-badge">{Icons.check}</span>}</span>
  </div>
}

function Lines({ widths }: { widths: string[] }) {
  return <span className="ta-lines">{widths.map((w, i) => <b key={`${w}${i}`} className={`ta-line ${w}`} />)}</span>
}

function Tile({ shown, sent }: { shown: boolean; sent?: boolean }) {
  return <span className={`ta-tile ta-pop${on(shown)}`}>
    <i className="ta-av" /><Lines widths={["w80", "w50"]} />
    {sent !== undefined && <span className={`ta-sent ta-pop${on(sent)}`}>{Icons.check}</span>}
  </span>
}

function Column({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={`ta-col ta-tone-${tone}`}><span className="ta-col-head"><i className="ta-dot" /><b className="ta-line w60" /></span>{children}</span>
}

/** Reminders: the traffic-light board fills tile by tile, then one email flies to Reminder activity. */
function RemindersArt() {
  const s = useLoop(9, 7)
  return <div className="ta-card ta-board">
    <Column tone="red"><Tile shown={s >= 1} sent={s >= 7} /><Tile shown={s >= 3} /></Column>
    <Column tone="amber"><Tile shown={s >= 2} /><Tile shown={s >= 4} /></Column>
    <Column tone="green"><Tile shown={s >= 5} /><span className={`ta-activity ta-pop${on(s >= 7)}`}><span className="ta-mail-dot">{Icons.mail}</span><b className="ta-line w60" /></span></Column>
    <span className={`ta-fly${s === 6 ? " is-on" : s >= 7 ? " is-gone" : ""}`}><span className="ta-mail-dot">{Icons.mail}</span></span>
  </div>
}

const STOPS = [
  { date: "Feb 3", kind: "done" }, { date: "Feb 17", kind: "done" }, { date: "Feb 24", kind: "now" }, { date: "Mar 1", kind: "todo" }, { date: "Mar 3", kind: "event" },
] as const

/** Plan → Events: the metro line draws stop by stop, each with its date, then an at-risk task rises. */
function EventsArt() {
  const s = useLoop(9, 7)
  const shown = Math.min(s, STOPS.length)
  const reach = shown > 1 ? (shown - 1) / (STOPS.length - 1) : 0
  const done = Math.min(Math.max(shown - 1, 0), 2) / (STOPS.length - 1)
  return <div className="ta-card ta-metro">
    <span className="ta-metro-head"><i className="ta-dot ta-tone-blue" /><b className="ta-line w40" /><span className="ta-date-chip">Mar 3</span></span>
    <span className="ta-metro-line">
      <span className="ta-track" style={{ "--fill": reach } as CSSProperties} />
      <span className="ta-track is-done" style={{ "--fill": done } as CSSProperties} />
      {STOPS.map((stop, i) => <span key={stop.date} className={`ta-stop ta-pop is-${stop.kind}${on(s > i)}`}>
        <i className="ta-node">{stop.kind === "done" && Icons.check}</i><span className="ta-stop-date">{stop.date}</span>
      </span>)}
    </span>
    <span className={`ta-next ta-rise${on(s >= 6)}`}><span className="ta-next-tag">At risk</span><b className="ta-line w50" /><i className="ta-av" /></span>
  </div>
}

const TASK_ROWS: { tone: Tone; width: string; doneAt: number }[] = [
  { tone: "blue", width: "w70", doneAt: 2 }, { tone: "orange", width: "w50", doneAt: 3 }, { tone: "purple", width: "w60", doneAt: 0 }, { tone: "blue", width: "w40", doneAt: 4 },
]

/** Plan → Tasks: rows tick off one by one and turn green; the waiting one stays purple. */
function TasksArt() {
  const s = useLoop(8, 5)
  return <div className="ta-card ta-tasks">
    <span className="ta-tabs"><span className="is-current">My tasks</span><span>Team tasks</span></span>
    {TASK_ROWS.map((row, i) => <span key={`${row.tone}${i}`} className={`ta-row${on(row.doneAt > 0 && s >= row.doneAt)}`} style={{ "--i": i } as CSSProperties}>
      <span className="ta-box">{Icons.check}</span>
      <span className="ta-row-title"><b className={`ta-line ${row.width}`} /></span>
      <i className="ta-av" />
      <span className={`ta-chip ta-tone-${row.tone}`}><i className="ta-chip-done" /></span>
    </span>)}
  </div>
}

const LOADS: { tone: Tone; value: number }[] = [{ tone: "green", value: 0.32 }, { tone: "amber", value: 0.6 }, { tone: "red", value: 0.9 }]
const BUSY = new Set([1, 3, 5, 6, 9, 11, 13])
const SLOT = 7

/** Team: workload bars grow, a "+5" cheer floats up, and a free meeting slot lights up in the calendar. */
function TeamArt() {
  const s = useLoop(8, 6)
  return <div className="ta-team">
    <span className="ta-card ta-load">
      {LOADS.map((load, i) => <span key={load.tone} className="ta-load-row">
        <i className="ta-av" />
        <span className="ta-bar-track"><span className={`ta-bar ta-tone-${load.tone}`} style={{ "--v": s >= 1 ? load.value : 0, "--i": i } as CSSProperties} /></span>
      </span>)}
      <span className={`ta-points${s === 3 || s === 4 ? " is-on" : s >= 5 ? " is-gone" : ""}`}><span className="ta-star">{SPARK_ICON}</span>+5</span>
    </span>
    <span className="ta-card ta-cal">
      {Array.from({ length: 15 }, (_, i) => <i key={i} className={`ta-cell${BUSY.has(i) ? " is-busy" : ""}${i === SLOT ? ` is-slot${on(s >= 4)}` : ""}`} />)}
    </span>
  </div>
}

/** Playbook → Experience: a question opens to its answer, Ask AI sparkles, and a new experience joins the list. */
function PlaybookArt() {
  const s = useLoop(8, 5)
  return <div className="ta-card ta-play">
    <span className={`ta-tabs ta-slide-tabs${s >= 6 ? " is-right" : ""}`}><i className="ta-tab-ind" /><span>Our club</span><span>Our community</span></span>
    <span className={`ta-qa${on(s >= 1)}`}>
      <span className="ta-q"><i className="ta-q-mark">Q</i><b className="ta-line w70" /><i className="ta-caret" /></span>
      <span className="ta-a"><Lines widths={["w90", "w60"]} /><span className={`ta-askai ta-pop${on(s >= 2)}${s === 3 ? " is-burst" : ""}`}><span className="ta-spark">{SPARK_ICON}</span>Ask AI</span></span>
    </span>
    <span className="ta-qa"><span className="ta-q"><i className="ta-q-mark">Q</i><b className="ta-line w50" /><i className="ta-caret" /></span></span>
    <span className={`ta-qa ta-new ta-pop${on(s >= 4)}`}><span className="ta-q"><i className="ta-q-mark">+</i><b className="ta-line w40" /></span></span>
  </div>
}

const HANDOFF_STEPS = ["Name", "Read", "Cards", "Meet", "Hand over"]

/** Playbook → Handoff: the five steps fill in turn, then the role's key passes to the next officer. */
function HandoffArt() {
  const s = useLoop(9, 7)
  return <div className="ta-card ta-hand">
    <span className="ta-hand-people">
      <i className="ta-av ta-av-lg" />
      <span className="ta-hand-path"><span className={`ta-baton${on(s >= 6)}`}><span className="ta-key">{KEY_ICON}</span></span></span>
      <i className={`ta-av ta-av-lg is-next${on(s >= 7)}`} />
    </span>
    <span className="ta-steps">
      {HANDOFF_STEPS.map((label, i) => <span key={label} className={`ta-step${on(s > i)}`} style={{ "--i": i } as CSSProperties}>
        <span className="ta-step-bar"><i /></span>
        <span className="ta-step-label"><span className="ta-step-check">{Icons.check}</span>{label}</span>
      </span>)}
    </span>
  </div>
}

/** Ask Platypus: the side panel slides in, a question goes out, Platypus types, answers and creates a task. */
function AskArt() {
  const s = useLoop(9, 6)
  return <div className="ta-card ta-ask">
    <span className="ta-page"><Lines widths={["w40", "w80", "w60"]} /><span className="ta-page-cards"><i /><i /></span></span>
    <span className={`ta-fab${on(s === 0)}`}>{CHAT_ICON}</span>
    <span className={`ta-panel${on(s >= 1)}`}>
      <span className="ta-tabs"><span className="is-current">Ask</span><span>Details</span></span>
      <span className={`ta-bubble is-me ta-pop${on(s >= 2)}`}><Lines widths={["w80", "w50"]} /></span>
      <span className={`ta-bubble is-ai ta-pop${on(s >= 3)}`}>
        <span className={`ta-typing${on(s === 3)}`}><i /><i /><i /></span>
        <span className={`ta-reply${on(s >= 4)}`}><Lines widths={["w90", "w60"]} /></span>
      </span>
      <span className={`ta-made ta-pop${on(s >= 5)}`}><span className="ta-made-check">{Icons.check}</span><b className="ta-line w60" /></span>
    </span>
  </div>
}

/** Settings: the section list steps down while switches turn on and Reminders moves to Review first. */
function SettingsArt() {
  const s = useLoop(8, 5)
  return <div className="ta-card ta-set">
    <span className="ta-set-nav">
      <i className="ta-set-ind" style={{ "--k": Math.min(s, 5) } as CSSProperties} />
      {["w70", "w90", "w70", "w80", "w60", "w80"].map((w, i) => <b key={`${w}${i}`} className={`ta-line ${w}`} />)}
    </span>
    <span className="ta-set-body">
      {[0, 1, 2].map(i => <span key={i} className="ta-set-row"><b className={`ta-line ${i === 1 ? "w50" : "w70"}`} /><span className={`ta-switch${on(s > i)}`}><i /></span></span>)}
      <span className="ta-set-row"><b className="ta-line w40" /><span className={`ta-seg2${on(s >= 4)}`}><i className="ta-seg2-ind" /><span>Auto</span><span>Review</span></span></span>
    </span>
  </div>
}

export default FeatureTour
