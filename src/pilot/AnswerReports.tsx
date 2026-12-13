import { useEffect, useState } from "react"
import { ApiError, callApi } from "../lib/api"
import type { AnswerReport, AnswerReportsReply } from "./reports"

const SOURCES: Record<AnswerReport["source"], string> = { ask: "Ask", playbook: "Playbook", other: "Other" }
const REASONS: Record<NonNullable<AnswerReport["reason"]>, string> = {
  outdated: "Outdated", untrue: "Not true", missing: "Missing something", other: "Other",
}

type Load = { kind: "loading" } | { kind: "failed"; message: string } | { kind: "not_set_up" }
  | { kind: "ready"; reports: AnswerReport[]; truncated: boolean }

/** Every "This is wrong" report on Ask and Playbook answers across clubs, open ones first (src/pilot/reports.ts). */
export function AnswerReports() {
  const [load, setLoad] = useState<Load>({ kind: "loading" })
  const [reload, setReload] = useState(0)
  const [showDone, setShowDone] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    setLoad({ kind: "loading" })
    void callApi<AnswerReportsReply>("/pilot-reports", undefined, 12_000, controller.signal)
      .then(reply => {
        if (controller.signal.aborted) return
        setLoad(reply.state === "ready" ? { kind: "ready", reports: reply.reports, truncated: reply.truncated }
          : reply.state === "not_set_up" ? { kind: "not_set_up" } : { kind: "failed", message: "Reported answers could not load." })
      })
      .catch(error => {
        if (controller.signal.aborted) return
        setLoad({ kind: "failed", message: error instanceof ApiError && [401, 403, 404].includes(error.status)
          ? "Reported answers are unavailable for this account." : "Reported answers could not load." })
      })
    return () => controller.abort()
  }, [reload])

  if (load.kind === "loading") return <p role="status">Loading reported answers…</p>
  if (load.kind === "not_set_up") return <p role="status" data-testid="admin-reports-not-set-up">Reported answers are not set up on this server yet.</p>
  if (load.kind === "failed") return <p role="alert">{load.message} <button type="button" className="btn small" onClick={() => setReload(n => n + 1)}>Retry</button></p>
  const open = load.reports.filter(report => !report.done).length
  const shown = showDone ? load.reports : load.reports.filter(report => !report.done)
  return <>
    <p className="small muted" data-testid="admin-reports-count">
      {open} open of {load.reports.length}.{load.truncated ? " Only the first 500 are shown." : ""}
    </p>
    <label className="small">
      <input type="checkbox" checked={showDone} onChange={event => setShowDone(event.target.checked)} data-testid="admin-reports-done" /> Show resolved reports
    </label>
    {!shown.length ? <p>No reports in this view.</p> : <div className="tbl-wrap"><table className="tbl" aria-label="Reported answers">
      <thead><tr><th scope="col">Reported</th><th scope="col">Club</th><th scope="col">Where</th><th scope="col">Question</th>
        <th scope="col">Answer</th><th scope="col">Reason</th><th scope="col">Reporter code</th><th scope="col">Status</th></tr></thead>
      <tbody>{shown.map(report => <tr key={report.key}>
        <td>{report.on || "—"}</td>
        <td>{report.isTest ? `${report.clubName} (test)` : report.clubName}</td>
        <td>{SOURCES[report.source]}</td>
        <td>{report.question ?? "—"}</td>
        <td>{report.answer ?? "—"}</td>
        <td>{[report.reason ? REASONS[report.reason] : null, report.note].filter(Boolean).join(": ") || "—"}</td>
        <td>{report.reporter ?? "—"}</td>
        <td>{report.done ? "Resolved" : "Open"}</td>
      </tr>)}</tbody>
    </table></div>}
  </>
}
