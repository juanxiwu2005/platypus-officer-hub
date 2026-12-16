import { lazy, Suspense, useEffect, useRef, type ReactNode } from "react"
import { useLocation, useNavigate } from "react-router-dom"
import { useStore, useViewer } from "../../data/store"
import { useRail } from "./RailContext"
import { NudgeComposer } from "../NudgeComposer"
import { Empty } from "../ui"
import { RouteLoading } from "../RouteLoading"

/*
 * The Details tab's body: whatever was clicked. Split from Rail.tsx (2026-12-12) so that it loads with the first Details
 * open instead of in the entry bundle, which keeps Today under its JavaScript budget (e2e/bundle-performance.spec.ts).
 */
// Ask, task details and reminders stay eager for Today. Auxiliary editors load when opened.
const PlanTaskPanel = lazy(() => import("../../reminders/PlanTaskPanel"))
const FundingDetail = lazy(() => import("../../pages/Funding").then(module => ({ default: module.FundingDetail })))
const BudgetLineDetail = lazy(() => import("./BudgetLineDetail"))
const TaskDetail = lazy(() => import("../TaskDetail").then(module => ({ default: module.TaskDetail })))
const PartnerDetail = lazy(() => import("../crm/ContactDetail").then(module => ({ default: module.PartnerDetail })))
const OrgDetail = lazy(() => import("../crm/OrgDetail").then(module => ({ default: module.OrgDetail })))
const ReminderHistoryPanel = lazy(() => import("../../reminders/DigestPanel").then(module => ({ default: module.ReminderHistoryPanel })))
const EventDetail = lazy(() => import("../EventDetail").then(module => ({ default: module.EventDetail })))
const NewEventDetail = lazy(() => import("./NewEventDetail"))
const NewTaskDetail = lazy(() => import("./NewTaskDetail"))
const GiveCheer = lazy(() => import("../cheers/GiveCheer"))
const BoardItemDetail = lazy(() => import("../../reminders/BoardItemDetail"))
const PlaybookDetail = lazy(() => import("../playbook/PlaybookDetail"))

export default function DetailView() {
  const rail = useRail()
  const { state } = useStore()
  const { person } = useViewer()
  const navigate = useNavigate()
  const location = useLocation()
  const d = rail.detail!
  const box = useRef<HTMLDivElement>(null)
  // Every kind of detail takes focus when it opens or changes (unless it already put focus inside itself).
  const key = d.kind === "budgetLine"
    ? `budgetLine:${d.eventId}:${d.lineId ?? "new"}`
    : d.kind === "node" || d.kind === "task" || d.kind === "nudge" || d.kind === "partner" || d.kind === "reminderItem" || d.kind === "roles" ? `${d.kind}:${d.id}` : d.kind === "event" ? `${d.kind}:${d.eventId}${d.action ? `:${d.action}:${d.at ?? 0}` : ""}` : d.kind === "funding" ? `${d.kind}:${d.eventId}` : d.kind === "cheer" ? `${d.kind}:${(d.toIds ?? []).join(",")}:${d.nodeId ?? ""}` : d.kind === "newEvent" || d.kind === "newTask" || d.kind === "playbookNew" ? `${d.kind}:${d.n}` : d.kind === "playbookAnswer" ? `${d.kind}:${d.questionId}:${d.answerId}:${d.compose}` : d.kind
  useEffect(() => {
    box.current?.scrollTo?.({ top: 0 })
    if (box.current && !box.current.contains(document.activeElement)) box.current.focus()
  }, [key])
  const close = () => {
    if (d.kind === "task" && location.pathname === "/tasks" && location.search.includes("node=")) navigate("/tasks", { replace: true })
    if (d.kind === "task" && location.pathname === "/events" && new URLSearchParams(location.search).has("node")) {
      const params = new URLSearchParams(location.search)
      for (const key of ["node", "access", "from"]) params.delete(key)
      navigate(`/events?${params}`, { replace: true })
    }
    rail.closeDetail()
  }
  useEffect(() => {
    if (d.kind === "nudge") return // the reminder composer handles Escape itself
    // A reminder composer open inside a board item's Details closes itself first.
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented && !box.current?.querySelector("[data-testid=nudge-panel]")) close() }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  })
  // Reset discards the open editor too, including unsaved local form state.
  useEffect(() => {
    const reset = () => rail.closeDetail()
    window.addEventListener("platypus:reset", reset)
    return () => window.removeEventListener("platypus:reset", reset)
  }, [rail.closeDetail])
  const region = { role: "region", "aria-label": "Details", tabIndex: -1 } as const
  const closer = <div className="detail-bar"><span className="spacer" /><button type="button" className="btn btn-quiet icon-btn" aria-label="Close details" onClick={close}>✕</button></div>
  let body: ReactNode = null
  switch (d.kind) {
    case "node": {
      const node = state.nodes.find(n => n.id === d.id)
      body = node ? <TaskDetail key={`${node.id}:${state.viewerId}`} node={node} actorId={person.id} /> : <Empty>This task no longer exists.</Empty>
      break
    }
    case "workflow": body = rail.workflowDetail ?? <Empty>No step open.</Empty>; break
    case "roles": body = rail.workflowDetail ?? <Empty>No role open.</Empty>; break
    case "nudge": return <div ref={box} className="detail-scroll" {...region}><NudgeComposer key={d.id} nodeId={d.id} onClose={close} /></div>
    case "task": {
      const node = state.nodes.find(n => n.id === d.id)
      body = (location.pathname === "/events" || (location.pathname === "/tasks" && new URLSearchParams(location.search).has("access"))) ? <PlanTaskPanel nodeId={d.id} /> : node ? <TaskDetail key={`${node.id}:${state.viewerId}`} node={node} actorId={person.id} initialReply={d.reply} /> : <Empty>This task no longer exists.</Empty>
      break
    }
    case "reminderRule": body = rail.workflowDetail ?? <Empty>Choose a reminder on the timeline.</Empty>; break
    case "reminderHistory": body = <ReminderHistoryPanel />; break
    case "reminderItem": body = <BoardItemDetail id={d.id} />; break
    case "funding": body = <FundingDetail eventId={d.eventId} />; break
    case "budgetLine": body = <BudgetLineDetail key={`${state.demoLinkKey}:${state.viewerId}:${key}`} eventId={d.eventId} lineId={d.lineId} />; break
    case "event": body = <EventDetail key={`${d.eventId}:${d.action ?? ""}:${d.at ?? 0}`} eventId={d.eventId} created={d.created} action={d.action} />; break
    case "newEvent": body = <NewEventDetail n={d.n} />; break
    case "newTask": body = <NewTaskDetail key={state.viewerId} n={d.n} onCreated={d.onCreated} />; break
    case "partner": body = <PartnerDetail id={d.id} />; break
    case "org": body = <OrgDetail id={d.id} />; break
    // Cheers (R1): Give points. A new prefill (another person or task) starts a fresh form.
    case "playbookAnswer": case "playbookNew": body = <PlaybookDetail key={`${state.viewerId}:${key}`} d={d} />; break
    case "cheer": body = <GiveCheer key={`${state.viewerId}:${(d.toIds ?? []).join(",")}:${d.nodeId ?? ""}`} toIds={d.toIds} nodeId={d.nodeId} />; break
  }
  return <div ref={box} className="detail-scroll" {...region}>{closer}<Suspense fallback={<RouteLoading label="Loading details…" />}>{body}</Suspense></div>
}
