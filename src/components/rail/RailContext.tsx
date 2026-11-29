import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { emitUi } from "../../lib/uiLog"
import type { PlaybookAskContext } from "../../lib/playbookAsk"

/**
 * The right rail (v1.1, decision 1): one column on the right of every page with two tabs.
 * "Ask" is the only AI entry point; "Details" shows whatever was clicked.
 */
export type Detail =
  | { kind: "node"; id: string }
  | { kind: "task"; id: string; reply?: string | null }
  | { kind: "nudge"; id: string }
  /** Recorded reminder emails, replies and no-reply follow-ups. Follow up opens the person's row on the home page (step 0). */
  | { kind: "reminderHistory" }
  | { kind: "funding"; eventId: string }
  | { kind: "event"; eventId: string }
  | { kind: "partner"; id: string }
  | { kind: "org"; id: string }
  /**
   * A role's handover (2026-11-29): no longer shown in the rail. Details opens /handoff/<roleId> and closes. Kept only while an
   * older caller (the six-step board) still uses it; remove once nothing calls rail.show({ kind: "handoff" }).
   */
  | { kind: "handoff"; roleId: string }
  /** Cheers (R1): the Give points form, optionally with recipients and a task already chosen. */
  | { kind: "cheer"; toIds?: string[]; nodeId?: string }
  | { kind: "workflow" }

export type RailTab = "ask" | "details"

interface RailValue {
  open: boolean
  setOpen: (open: boolean) => void
  tab: RailTab
  setTab: (tab: RailTab) => void
  detail: Detail | null
  /** Open something in Details. */
  show: (d: Detail) => void
  /** Close Details and go back to Ask. */
  closeDetail: () => void
  /** Settings supplies its selected workflow-step editor to the shared Details tab. */
  setWorkflowDetail: (content: ReactNode | null) => void
  workflowDetail: ReactNode | null
  /** Put a question into the Ask box (and send it if `send`). Ends any Playbook question context. */
  ask: (text: string, send?: boolean) => void
  /**
   * Ask AI on a Playbook question: the question goes into the Ask box (not sent) and Ask looks at it ("Looking at: …"), so a
   * message sent while the chip shows carries the context as `playbookQuestion` (docs/feedback-fix/PLAYBOOK_ASK_INTERFACE.md).
   */
  askAbout: (context: PlaybookAskContext) => void
  /** The Playbook question Ask is looking at, until the chip is closed, another question is asked from elsewhere, or the page changes. */
  askContext: PlaybookAskContext | null
  clearAskContext: () => void
  pending: { text: string; send: boolean; n: number } | null
  takePending: () => void
  /** A new event waiting for its plan check (M2b). Kept here so it survives the Ask panel closing on a phone. */
  reviewEventId: string | null
  requestReview: (eventId: string) => void
  takeReview: () => void
  /** "+ New event" (FB-5): show the empty event form in Ask at once, without AI. Ask takes the request when it is mounted. */
  newEvent: () => void
  formRequest: { kind: "event"; n: number } | null
  takeFormRequest: () => void
}

const RailCtx = createContext<RailValue | null>(null)
const OPEN_KEY = "platypus.v1.railOpen"
const wide = () => typeof window !== "undefined" && !!window.matchMedia?.("(min-width: 1200px)").matches
/** True when the rail sits beside the page; on narrower screens it covers the page. */
export const railBesidePage = wide

function initialOpen(): boolean {
  if (!wide()) return false
  try {
    const v = window.localStorage.getItem(OPEN_KEY)
    if (v === "0") return false
  } catch { /* storage unavailable */ }
  return true
}

export function RailProvider({ children }: { children: ReactNode }) {
  const [open, setOpenState] = useState(initialOpen)
  const [tab, setTab] = useState<RailTab>("ask")
  const [detail, setDetail] = useState<Detail | null>(null)
  const [workflowDetail, setWorkflowDetailState] = useState<ReactNode | null>(null)
  const openedForDetail = useRef(false)
  const openRef = useRef(open)
  openRef.current = open
  // What had focus when Details opened, so closing Details can give focus back (keyboard users).
  const returnFocus = useRef<HTMLElement | null>(null)
  const detailOpen = useRef(false)
  const [pending, setPending] = useState<RailValue["pending"]>(null)

  const setOpen = useCallback((v: boolean) => {
    setOpenState(v)
    if (wide()) try { window.localStorage.setItem(OPEN_KEY, v ? "1" : "0") } catch { /* storage unavailable */ }
  }, [])
  const show = useCallback((d: Detail) => {
    const a = document.activeElement
    // A new page trigger replaces the previous one; nested editors inside the rail keep that page trigger.
    if (a instanceof HTMLElement && a !== document.body && !a.closest(".rail")) returnFocus.current = a
    else if (!detailOpen.current) returnFocus.current = null
    detailOpen.current = true
    // Research log: what was opened (kind and id of fictional data), not its content.
    emitUi("ui.details", { action: "open", kind: d.kind, id: "id" in d ? d.id : "eventId" in d ? d.eventId : "roleId" in d ? d.roleId : null })
    setDetail(d)
    setTab("details")
    if (!openRef.current) openedForDetail.current = true
    setOpenState(true)
  }, [])
  const closeDetail = useCallback(() => {
    if (detailOpen.current) emitUi("ui.details", { action: "close" })
    detailOpen.current = false
    const back = returnFocus.current
    returnFocus.current = null
    if (back) setTimeout(() => { if (back.isConnected) back.focus() }, 0)
    setDetail(null)
    setWorkflowDetailState(null)
    setTab("ask")
    if (openedForDetail.current) setOpenState(false)
    openedForDetail.current = false
  }, [])
  const setWorkflowDetail = useCallback((content: ReactNode | null) => {
    // Selecting a task explicitly calls show(). Refreshing its controlled form
    // must not reopen a rail the person just hid (for example after autosave).
    setWorkflowDetailState(content)
  }, [])
  const [askContext, setAskContext] = useState<PlaybookAskContext | null>(null)
  const ask = useCallback((text: string, send = false) => {
    setAskContext(null)
    setPending(p => ({ text, send, n: (p?.n ?? 0) + 1 }))
    setTab("ask")
    setOpenState(true)
  }, [])
  const askAbout = useCallback((context: PlaybookAskContext) => {
    setAskContext(context)
    setPending(p => ({ text: context.question, send: false, n: (p?.n ?? 0) + 1 }))
    setTab("ask")
    setOpenState(true)
  }, [])
  const clearAskContext = useCallback(() => setAskContext(null), [])
  const takePending = useCallback(() => setPending(null), [])
  const [reviewEventId, setReviewEventId] = useState<string | null>(null)
  const requestReview = useCallback((eventId: string) => { setReviewEventId(eventId); setTab("ask"); setOpenState(true) }, [])
  const takeReview = useCallback(() => setReviewEventId(null), [])
  const [formRequest, setFormRequest] = useState<RailValue["formRequest"]>(null)
  const newEvent = useCallback(() => {
    setFormRequest(r => ({ kind: "event", n: (r?.n ?? 0) + 1 }))
    setTab("ask")
    setOpenState(true)
  }, [])
  const takeFormRequest = useCallback(() => setFormRequest(null), [])

  // "/" focuses the Ask box from anywhere (unless typing in a field).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey || (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)))) return
      e.preventDefault()
      setTab("ask"); setOpenState(true)
      setTimeout(() => document.getElementById("ask-input")?.focus(), 30)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  const value = useMemo(() => ({ open, setOpen, tab, setTab, detail, show, closeDetail, setWorkflowDetail, workflowDetail, ask, askAbout, askContext, clearAskContext, pending, takePending, reviewEventId, requestReview, takeReview, newEvent, formRequest, takeFormRequest }), [open, setOpen, tab, detail, show, closeDetail, setWorkflowDetail, workflowDetail, ask, askAbout, askContext, clearAskContext, pending, takePending, reviewEventId, requestReview, takeReview, newEvent, formRequest, takeFormRequest])
  return <RailCtx.Provider value={value}>{children}</RailCtx.Provider>
}

export function useRail(): RailValue {
  const v = useContext(RailCtx)
  if (!v) throw new Error("useRail must be used inside <RailProvider>")
  return v
}

/** For components that may render outside the main layout (officer page, tests). */
export function useOptionalRail(): RailValue | null {
  return useContext(RailCtx)
}
