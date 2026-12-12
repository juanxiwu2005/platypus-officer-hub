import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { emitUi } from "../../lib/uiLog"
import type { PlaybookAskContext } from "../../lib/playbookAsk"
import type { NewTaskCreated } from "./NewTaskDetail"

/**
 * The right rail (v1.1, decision 1): one column on the right of every page with two tabs.
 * "Ask" is the only AI entry point; "Details" shows whatever was clicked.
 */
/** What the event menu (right click in the event list) opens Details at; Archive needs no question and is done at once. */
export type EventAction = "edit" | "cancel" | "delete"

export type Detail =
  | { kind: "node"; id: string }
  | { kind: "task"; id: string; reply?: string | null }
  | { kind: "nudge"; id: string }
  /** Recorded reminder emails, replies and no-reply follow-ups. Follow up opens the person's row on the home page (step 0). */
  | { kind: "reminderHistory" }
  | { kind: "reminderRule"; id: string | null }
  /** One tile of the home page's traffic-light board (2026-12-02): `mail:`, `sent:`, `going:`, `held:` + person, `task:` or `fix:` + task. */
  | { kind: "reminderItem"; id: string }
  | { kind: "funding"; eventId: string }
  | { kind: "budgetLine"; eventId: string; lineId?: string }
  /** One event's Details: read-only facts with Edit, and Cancel, Archive or Delete. `created` names the change set that just created it. */
  | { kind: "event"; eventId: string; created?: string; action?: EventAction; at?: number }
  /** The New event form (Events design A v2, 2026-12-02): it opens in Details, and the same panel shows the event once created. `n` counts presses. */
  | { kind: "newEvent"; n: number }
  /** "+ New task" on the Tasks page (Juanxi, 2026-12-12): the form opens in Details. `n` counts presses; `onCreated` lets the page show its notice. */
  | { kind: "newTask"; n: number; onCreated?: NewTaskCreated }
  | { kind: "partner"; id: string }
  | { kind: "org"; id: string }
  /** Cheers (R1): the Give points form, optionally with recipients and a task already chosen. */
  | { kind: "cheer"; toIds?: string[]; nodeId?: string }
  | { kind: "workflow" }
  /** Settings → People & teams: the selected role or team's editor, supplied by the page like the workflow step editor (Juanxi, 2026-12-02). */
  | { kind: "roles"; id: string }
  /**
   * Playbook (design A, Juanxi 2026-12-02): one answer's Details, or a question with no answer picked. `compose` opens
   * "Add your experience" at once.
   */
  | { kind: "playbookAnswer"; questionId: string; answerId?: string; compose?: boolean }
  /** Playbook "+ Add experience": the New question form in Details. `n` counts presses. */
  | { kind: "playbookNew"; n: number; category?: string }

export type RailTab = "ask" | "details"

interface RailValue {
  open: boolean
  setOpen: (open: boolean) => void
  tab: RailTab
  setTab: (tab: RailTab) => void
  detail: Detail | null
  /** Open something in Details. */
  show: (d: Detail) => void
  /**
   * Clear Details. Beside the page (1200px and wider) the panel stays open and Details shows its empty line
   * (Juanxi, 2026-12-02: the panel always stays, so the layout never jumps). Where it covers the page it goes back to Ask
   * and closes again if it was opened for this item, as before.
   */
  closeDetail: () => void
  /** Settings supplies its selected workflow-step editor, or role or team editor, to the shared Details tab. */
  setWorkflowDetail: (content: ReactNode | null) => void
  workflowDetail: ReactNode | null
  /** Put a question into the Ask box (and send it if `send`). Ends any Playbook question context. */
  ask: (text: string, send?: boolean, policySourceId?: string) => void
  /**
   * Ask AI on a Playbook question: the question goes into the Ask box (not sent) and Ask looks at it ("Looking at: …"), so a
   * message sent while the chip shows carries the context as `playbookQuestion` (docs/feedback-fix/PLAYBOOK_ASK_INTERFACE.md).
   */
  askAbout: (context: PlaybookAskContext) => void
  /** The Playbook question Ask is looking at, until the chip is closed, another question is asked from elsewhere, or the page changes. */
  askContext: PlaybookAskContext | null
  clearAskContext: () => void
  pending: { text: string; send: boolean; n: number; policySourceId?: string } | null
  takePending: () => void
  /** A new event waiting for its plan check (M2b). Kept here so it survives the Ask panel closing on a phone. */
  review: { eventId: string; waitForEventPage: boolean } | null
  /** Keep Details open when requested and defer a post-creation review until navigation has selected the new event. */
  requestReview: (eventId: string, options?: { keepTab?: boolean; waitForEventPage?: boolean }) => void
  takeReview: (eventId: string) => void
  /** "+ New event": open the empty event form in Details at once, without AI (Events design A v2, 2026-12-02). */
  newEvent: () => void
}

const RailCtx = createContext<RailValue | null>(null)
/**
 * v2 (Juanxi, 2026-12-02): the panel now stays open on every page, so a "hidden" choice saved under the v1 key no longer
 * applies and everyone starts with it open once. Hiding it with > is still remembered.
 */
const OPEN_KEY = "platypus.v2.railOpen"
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
    emitUi("ui.details", { action: "open", kind: d.kind, id: "id" in d ? d.id : "eventId" in d ? d.eventId : null })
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
    if (!wide()) {
      setTab("ask")
      if (openedForDetail.current) setOpenState(false)
    }
    openedForDetail.current = false
  }, [])
  const setWorkflowDetail = useCallback((content: ReactNode | null) => {
    // Selecting a task explicitly calls show(). Refreshing its controlled form
    // must not reopen a rail the person just hid (for example after autosave).
    setWorkflowDetailState(content)
  }, [])
  const [askContext, setAskContext] = useState<PlaybookAskContext | null>(null)
  const ask = useCallback((text: string, send = false, policySourceId?: string) => {
    setAskContext(null)
    setPending(p => ({ text, send, n: (p?.n ?? 0) + 1, policySourceId }))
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
  const [review, setReview] = useState<RailValue["review"]>(null)
  const requestReview = useCallback<RailValue["requestReview"]>((eventId, { keepTab = false, waitForEventPage = false } = {}) => {
    setReview({ eventId, waitForEventPage })
    if (!keepTab) setTab("ask")
    setOpenState(true)
  }, [])
  const takeReview = useCallback((eventId: string) => setReview(current => current?.eventId === eventId ? null : current), [])
  const presses = useRef(0)
  const newEvent = useCallback(() => { presses.current += 1; show({ kind: "newEvent", n: presses.current }) }, [show])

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

  const value = useMemo(() => ({ open, setOpen, tab, setTab, detail, show, closeDetail, setWorkflowDetail, workflowDetail, ask, askAbout, askContext, clearAskContext, pending, takePending, review, requestReview, takeReview, newEvent }), [open, setOpen, tab, detail, show, closeDetail, setWorkflowDetail, workflowDetail, ask, askAbout, askContext, clearAskContext, pending, takePending, review, requestReview, takeReview, newEvent])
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
