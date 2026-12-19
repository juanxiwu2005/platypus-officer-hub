import { useEffect, useState } from "react"
import { PageHead } from "../components/Page"
import { ApiError, callApi } from "../lib/api"
import { useServerSession } from "../server/session"
import { BusinessMetricsView } from "../admin/BusinessMetrics"
import { AnswerReports } from "./AnswerReports"
import { PILOT_HISTORY_DAYS, pilotCsv, type PilotCursor, type PilotReport, type PilotReportKind } from "./contract"

const LABELS: Record<string, string> = {
  reminders: "Reminders", plan: "Plan", tasks: "Tasks", team: "Team", playbook: "Playbook", handoff: "Handoff",
  rules: "Rules", settings: "Settings", "task-related action": "Saved task actions",
}

function exportPage(report: PilotReport, view: PilotReportKind) {
  const url = URL.createObjectURL(new Blob([pilotCsv(report.rows)], { type: "text/csv;charset=utf-8" }))
  const link = document.createElement("a")
  link.href = url
  link.download = `platypus-pilot-${view}.csv`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1_000)
}

type AdminView = "business" | "pilot" | "reports"
/** netlify/functions/pilot-analytics.mts answers this (404) while pilot collection is switched off, before any account check. */
const PILOT_OFF = "Pilot measurement has not been started on this server."

/**
 * The operator page. Business (src/admin/metrics.ts, aggregates for running Platypus), Pilot usage (opt-in pilot analytics) and
 * Reported answers (src/pilot/reports.ts) are separate views, each with its own endpoint. Business and Reported answers work even
 * when pilot collection is switched off; the page opens on Business (Juanxi 2026-12-19).
 */
export default function PilotDashboard() {
  const session = useServerSession()
  const [admin, setAdmin] = useState<AdminView>("business")
  if (!session || session.test?.actingAs) return <p role="status">Pilot analytics is unavailable.</p>
  return <>
    <PageHead path="/admin" title="Admin" />
    <div className="action-row"><div className="seg" role="group" aria-label="Admin view">
      <button type="button" aria-pressed={admin === "business"} onClick={() => setAdmin("business")}>Business</button>
      <button type="button" aria-pressed={admin === "pilot"} onClick={() => setAdmin("pilot")}>Pilot usage</button>
      <button type="button" aria-pressed={admin === "reports"} onClick={() => setAdmin("reports")}>Reported answers</button>
    </div></div>
    {admin === "business" ? <BusinessMetricsView /> : admin === "pilot" ? <Dashboard /> : <div className="card"><AnswerReports /></div>}
  </>
}

function Dashboard() {
  const [view, setView] = useState<PilotReportKind>("usage")
  const [history, setHistory] = useState<PilotCursor[]>([])
  const [report, setReport] = useState<PilotReport | null>(null)
  const [error, setError] = useState("")
  const [off, setOff] = useState(false)
  const [reload, setReload] = useState(0)
  const cursor = history.at(-1)
  useEffect(() => {
    const controller = new AbortController()
    const params = new URLSearchParams({ view, ...(cursor ? { before: cursor.before, id: cursor.id } : {}) })
    void callApi<PilotReport>(`/pilot-analytics?${params}`, undefined, 12_000, controller.signal)
      .then(result => { if (!controller.signal.aborted) setReport(result) })
      .catch(error => {
        if (controller.signal.aborted) return
        const known = error instanceof ApiError && (error.status === 401 || error.status === 404)
        setOff(known && error.status === 404 && error.message === PILOT_OFF)
        setError(known ? error.message : "The pilot report could not load.")
      })
    return () => controller.abort()
  }, [view, cursor, reload])
  const transition = (change: () => void) => { setReport(null); setError(""); setOff(false); change() }
  const next = report?.next
  return <>
    <div className="card">
      {error && off && <p role="status">{error}</p>}
      {error && !off && <p role="alert">{error} <button type="button" className="btn small" onClick={() => transition(() => setReload(n => n + 1))}>Retry</button></p>}
      {!error && !report && <p role="status">Loading pilot analytics…</p>}
      {report && <>
        <div className="action-row">
          <div className="seg" role="group" aria-label="Pilot report">
            <button type="button" aria-pressed={view === "usage"} onClick={() => { if (view !== "usage") transition(() => { setView("usage"); setHistory([]) }) }}>Section usage</button>
            <button type="button" aria-pressed={view === "operations"} onClick={() => { if (view !== "operations") transition(() => { setView("operations"); setHistory([]) }) }}>Task activity</button>
          </div>
          <button type="button" className="btn small" disabled={!report.rows.length} onClick={() => exportPage(report, view)}>Download this page as CSV</button>
        </div>
        <p className="small muted">Up to {PILOT_HISTORY_DAYS} days of opted-in activity. Times are UTC.</p>
        <p className="small muted">{view === "usage" ? "Active time estimates time near an interaction while a section is visible and focused." : "Shows eligible saved task actions grouped by request. Email delivery, opens and clicks are outside this report."}</p>
        <div className="tbl-wrap"><table className="tbl" aria-label="Pilot summary">
          <thead><tr><th scope="col">Category</th><th scope="col">Participants</th><th scope="col">Count</th>
            {view === "usage" && <><th scope="col">Visible time (s)</th><th scope="col">Active time (s)</th></>}
          </tr></thead>
          <tbody>{report.summary.map(row => <tr key={row.category}><td>{LABELS[row.category] ?? row.category}</td>
            <td>{row.participants}</td><td>{row.count}</td>
            {view === "usage" && <><td>{row.visibleSeconds}</td><td>{row.activeSeconds}</td></>}
          </tr>)}</tbody>
        </table></div>
        {!report.rows.length ? <p>No records in this view.</p> : <div className="tbl-wrap"><table className="tbl" aria-label="Pilot records">
          <thead><tr><th scope="col">Recorded at</th><th scope="col">Club code</th><th scope="col">Participant code</th>
            <th scope="col">Category</th><th scope="col">Count</th>
            {view === "usage" && <><th scope="col">Visible time (s)</th><th scope="col">Active time (s)</th></>}
          </tr></thead>
          <tbody>{report.rows.map((row, index) => <tr key={index}>
            <td><time dateTime={row.recordedAt}>{new Date(row.recordedAt).toISOString().slice(0, 19).replace("T", " ")}</time></td>
            <td>{row.club}</td><td>{row.participant}</td><td>{LABELS[row.category] ?? row.category}</td><td>{row.count}</td>
            {view === "usage" && <><td>{row.visibleSeconds}</td><td>{row.activeSeconds}</td></>}
          </tr>)}</tbody>
        </table></div>}
        {(history.length > 0 || next) && <div className="action-row">
          <button type="button" className="btn small" disabled={!history.length} onClick={() => transition(() => setHistory(pages => pages.slice(0, -1)))}>Previous page</button>
          <button type="button" className="btn small" disabled={!next} onClick={() => { if (next) transition(() => setHistory(pages => [...pages, next])) }}>Next page</button>
        </div>}
      </>}
    </div>
  </>
}
