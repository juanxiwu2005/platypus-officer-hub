import { lazy, Suspense, useEffect, useRef, useState } from "react"
import { useStore } from "../../data/store"

// The inbox list loads the first time the bell opens, so it stays out of the entry bundle (five-step handover, 2026-11-29).
const PrivateInbox = lazy(() => import("../PrivateInbox").then(m => ({ default: m.PrivateInbox })))

export function Bell() {
  const { state } = useStore()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const unread = state.notifications.filter(n => n.recipientId === state.viewerId && !n.read).length
  useEffect(() => {
    if (!open) return
    const off = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener("mousedown", off)
    return () => document.removeEventListener("mousedown", off)
  }, [open])
  return <div className="menu-wrap" ref={ref}>
    <button type="button" className="btn btn-quiet icon-btn bell" aria-label={`Private updates, ${unread} unread`} aria-expanded={open} onClick={() => setOpen(!open)} data-testid="bell">
      <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 14V9a5 5 0 0110 0v5l1.5 1.5h-13zM8.5 17.5a1.6 1.6 0 003 0" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /></svg>
      {unread > 0 && <span className="badge">{unread}</span>}
    </button>
    <div className="menu wide" hidden={!open}>{open && <Suspense fallback={<p className="small muted">Loading…</p>}><PrivateInbox onPick={() => setOpen(false)} /></Suspense>}</div>
  </div>
}
