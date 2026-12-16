import { lazy, Suspense, useEffect, useRef } from "react"
import { useRail } from "./RailContext"
import { AskPanel } from "./AskPanel"
import { RouteLoading } from "../RouteLoading"
import { trapTabKey } from "../../lib/focus"

// Ask stays eager for Today; Details (and every editor it opens) loads with the first item opened.
const DetailView = lazy(() => import("./DetailView"))

/** Right rail: Ask (the only AI box) and Details (whatever was clicked). */
/**
 * `closing` is true from the moment the panel starts to leave until it is removed: the page underneath is usable again at once.
 * `shown` is false while the panel is arriving (its first painted frame) and while it leaves; the CSS slides between the two.
 */
export function Rail({ closing = false, shown = true }: { closing?: boolean; shown?: boolean }) {
  const rail = useRail()
  const { tab, setTab, detail } = rail
  const aside = useRef<HTMLElement>(null)
  // Below 1200px the rail floats over the page (full screen on a phone). Then focus must move into it, stay out of the
  // page underneath (full screen only), come back to the button that opened it, and Escape must close it.
  useEffect(() => {
    const overlay = window.matchMedia?.("(max-width: 1199px)").matches
    if (!overlay || closing) return
    const a = document.activeElement
    const opener = a instanceof HTMLElement && a !== document.body && !aside.current?.contains(a) ? a : null
    if (!aside.current?.contains(document.activeElement)) aside.current?.focus()
    // Phone (full screen): the whole page, top bar included, is covered. Tablet (861–1199px): the page is covered on the
    // right, so it is switched off too, and a click or tap on it closes the panel instead of doing nothing (Juanxi 2026-10-29).
    const phone = window.matchMedia("(max-width: 860px)").matches
    const covered = [...document.querySelectorAll<HTMLElement>(phone ? "header.topbar, nav.sidenav, #main" : "nav.sidenav, #main")]
    covered.forEach(el => el.setAttribute("inert", ""))
    const outside = (e: PointerEvent) => {
      const t = e.target as Element | null
      if (phone || !t || aside.current?.contains(t) || t.closest("header.topbar, .ask-fab, .task-edit-backdrop")) return
      rail.setOpen(false)
    }
    document.addEventListener("pointerdown", outside)
    return () => {
      document.removeEventListener("pointerdown", outside)
      covered.forEach(el => el.removeAttribute("inert"))
      // The round Ask button is removed while the panel is open, so after closing, look for whichever opener is on screen.
      setTimeout(() => {
        const shown = [...document.querySelectorAll<HTMLElement>(".ask-fab, [data-testid=ask-toggle]")].find(el => el.getClientRects().length)
        // Only fall back when nothing else (for example the details' own focus return) has already taken focus.
        const free = !document.activeElement || document.activeElement === document.body
        if (opener?.isConnected && free) opener.focus()
        else if (free) shown?.focus()
      }, 0)
    }
  }, [closing])
  const hasDetail = !!detail
  useEffect(() => {
    if (!window.matchMedia?.("(max-width: 1199px)").matches || closing) return
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return
      if (aside.current) trapTabKey(e, aside.current)
      if (e.key === "Escape" && !hasDetail) rail.setOpen(false)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [hasDetail, rail, closing])
  return <aside className="rail" aria-label="Assistant and details" data-testid="rail" data-state={shown && !closing ? "open" : "closed"} ref={aside} tabIndex={-1}>
    <div className="rail-tabs">
      <div role="tablist" aria-label="Side panel" className="tab-group">
        <button type="button" role="tab" aria-selected={tab === "ask"} onClick={() => setTab("ask")} data-testid="tab-ask">Ask</button>
        <button type="button" role="tab" aria-selected={tab === "details"} onClick={() => setTab("details")} data-testid="tab-details">Details</button>
      </div>
      <span className="spacer" />
      <button type="button" className="btn btn-quiet icon-btn" aria-label="Hide side panel" title="Hide side panel" onClick={() => rail.setOpen(false)}>
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M7 4l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
    </div>
    <div className="rail-body" hidden={tab !== "ask"}><AskPanel /></div>
    {/* Details is always there (2026-12-02): with nothing picked it says so in one line, so the panel never has to leave. */}
    <div className="rail-body" hidden={tab !== "details"}>{detail ? <Suspense fallback={<RouteLoading label="Loading details…" />}><DetailView /></Suspense> : <p className="detail-empty muted" data-testid="detail-empty">Pick an item to see details.</p>}</div>
  </aside>
}
