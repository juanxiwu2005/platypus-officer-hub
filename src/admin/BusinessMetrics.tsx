import { useEffect, useState, type CSSProperties } from "react"
import { ApiError, callApi } from "../lib/api"
import "../styles/ad-01-admin-business.css"
import {
  DUE_DAYS, FREE_DAYS, SEMESTER_PRICE, SEMESTER_PROMO_PRICE, YEAR_PRICE,
  type BillingPhase, type BusinessMetrics, type BusinessMetricsReply, type Scope,
} from "./metrics"

type Load = { kind: "loading" } | { kind: "failed"; message: string } | { kind: "not_set_up" } | { kind: "ready"; metrics: BusinessMetrics }

const money = (n: number) => `$${n.toLocaleString("en-US")}`
const pct = (part: number, whole: number) => whole > 0 ? `${Math.round((part / whole) * 100)}%` : "—"
const short = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })
const when = (iso: string | null) => iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) : "—"
const PHASES: Record<BillingPhase, string> = { trial: "Free period", invoice_due: "Invoice today", payment_due: "Invoiced, payment due", past_due: "Due date passed" }

/** Metrics that need new tracking or a new table; listed on the page so the gaps are visible (each waits on Juanxi's yes). */
const NOT_TRACKED = [
  "Which plan each club chose, invoice sent, paid, cancelled, and which clubs are free testers (needs a billing record per club).",
  "Ask and other AI calls by real clubs, failures and AI cost (needs a per-club daily counter, no message text).",
  "Demo page visits and sign-ups that came from the demo (needs a visit counter and a sign-up source flag).",
  "Pricing page visits and quote downloads (needs a visit counter).",
]

/** One stat tile: a big number, its label, and an optional line under it. */
function Tile({ value, label, note, testId }: { value: string; label: string; note?: string; testId?: string }) {
  return <div className="ad-tile" data-testid={testId}><b>{value}</b><span>{label}</span>{note && <small>{note}</small>}</div>
}

/** A single-series column chart; each column has its number in a hover title and in the table that follows it. */
function Columns({ data, label }: { data: { key: string; label: string; value: number }[]; label: string }) {
  const max = Math.max(1, ...data.map(d => d.value))
  return <div className="ad-columns" role="img" aria-label={`${label}: ${data.map(d => `${d.label} ${d.value}`).join(", ")}`}>
    {data.map(d => <div key={d.key} className="ad-col" title={`${d.label}: ${d.value}`}>
      <span className="ad-col-bar" style={{ "--v": `${(d.value / max) * 100}%` } as CSSProperties} />
      <span className="ad-col-label">{d.label}</span>
    </div>)}
  </div>
}

function Funnel({ scope }: { scope: Scope }) {
  const first = scope.funnel[0]?.count ?? 0
  return <ol className="ad-funnel" aria-label="Activation">
    {scope.funnel.map(step => <li key={step.key}>
      <span className="ad-funnel-label">{step.label}</span>
      <span className="ad-funnel-track"><span className="ad-funnel-bar" style={{ "--v": first ? `${(step.count / first) * 100}%` : "0%" } as CSSProperties} /></span>
      <span className="ad-funnel-num">{step.count} <span className="muted">({pct(step.count, first)})</span></span>
    </li>)}
  </ol>
}

/**
 * The Business view of the operator page (src/admin/metrics.ts, netlify/lib/adminMetrics.mts). Aggregates only; test clubs are left
 * out unless "Include test clubs" is ticked. Billing figures are estimates from each club's start date.
 */
export function BusinessMetricsView() {
  const [load, setLoad] = useState<Load>({ kind: "loading" })
  const [reload, setReload] = useState(0)
  const [withTest, setWithTest] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    setLoad({ kind: "loading" })
    void callApi<BusinessMetricsReply>("/admin-metrics", undefined, 20_000, controller.signal)
      .then(reply => {
        if (controller.signal.aborted) return
        setLoad(reply.state === "ready" ? { kind: "ready", metrics: reply.metrics }
          : reply.state === "not_set_up" ? { kind: "not_set_up" } : { kind: "failed", message: "The business view could not load." })
      })
      .catch(error => {
        if (controller.signal.aborted) return
        setLoad({ kind: "failed", message: error instanceof ApiError && [401, 403, 404].includes(error.status)
          ? "The business view is unavailable for this account." : "The business view could not load." })
      })
    return () => controller.abort()
  }, [reload])

  if (load.kind === "loading") return <p role="status">Loading the business view…</p>
  if (load.kind === "not_set_up") return <p role="status" data-testid="admin-business-not-set-up">The business view is not set up on this server yet.</p>
  if (load.kind === "failed") return <p role="alert">{load.message} <button type="button" className="btn small" onClick={() => setReload(n => n + 1)}>Retry</button></p>

  const m = load.metrics
  const s = withTest ? m.all : m.real
  const accountWeeks = new Map((m.accounts?.weeks ?? []).map(w => [w.week, w.count]))
  return <div className="ad-business" data-testid="admin-business">
    <div className="action-row">
      <label className="small"><input type="checkbox" checked={withTest} onChange={e => setWithTest(e.target.checked)} data-testid="admin-business-test" /> Include test clubs ({m.all.clubs.test})</label>
      <span className="small muted">Updated {new Date(m.generatedAt).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}</span>
      <button type="button" className="btn small" onClick={() => setReload(n => n + 1)}>Refresh</button>
    </div>
    {m.truncated && <p className="small muted" role="status">Some tables hit their read limit, so these numbers are a minimum.</p>}

    <section className="card" aria-labelledby="ad-overview">
      <h2 id="ad-overview">Overview</h2>
      <div className="ad-tiles">
        <Tile testId="admin-business-clubs" value={String(s.clubs.total)} label={withTest ? "Clubs" : "Real clubs"} note={`${s.clubs.new30} new in 30 days`} />
        <Tile value={`${s.active.clubs7}`} label="Clubs active this week" note={`${pct(s.active.clubs7, s.clubs.total)} of clubs · ${s.active.clubs30} in 30 days`} />
        <Tile value={`${s.active.members7}`} label="Members active this week" note={`${s.active.members30} in 30 days`} />
        <Tile value={`${s.seats.joined} / ${s.seats.officers}`} label="Officer seats joined" note={`${pct(s.seats.joined, s.seats.officers)} have an account`} />
        <Tile value={m.accounts ? String(m.accounts.total) : "—"} label="Accounts" note={m.accounts ? `${m.accounts.signedIn7} signed in this week · ${m.accounts.new30} new in 30 days` : "Could not read accounts"} />
        <Tile value={money(m.billing.estimatedInvoiced)} label="Estimated invoiced" note={`${m.billing.pastInvoice} clubs past day ${FREE_DAYS} (estimate)`} />
      </div>
    </section>

    <section className="card" aria-labelledby="ad-growth">
      <h2 id="ad-growth">Last 12 weeks</h2>
      <p className="small muted">Clubs active each week (any saved change by a member). Weeks start Monday, UTC.</p>
      <Columns label="Active clubs per week" data={s.weeks.map(w => ({ key: w.week, label: short(w.week), value: w.activeClubs }))} />
      <div className="tbl-wrap"><table className="tbl ad-tbl" aria-label="Weekly numbers">
        <thead><tr><th scope="col">Week of</th><th scope="col">New clubs</th><th scope="col">New accounts</th><th scope="col">Active clubs</th><th scope="col">Active members</th><th scope="col">Save batches</th></tr></thead>
        <tbody>{[...s.weeks].reverse().map(w => <tr key={w.week}>
          <td>{short(w.week)}</td><td>{w.newClubs}</td><td>{m.accounts ? accountWeeks.get(w.week) ?? 0 : "—"}</td>
          <td>{w.activeClubs}</td><td>{w.activeMembers}</td><td>{w.savedBatches}</td>
        </tr>)}</tbody>
      </table></div>
    </section>

    <div className="ad-two">
      <section className="card" aria-labelledby="ad-activation">
        <h2 id="ad-activation">Activation</h2>
        <p className="small muted">How far clubs got, as a share of clubs created.</p>
        <Funnel scope={s} />
      </section>
      <section className="card" aria-labelledby="ad-retention">
        <h2 id="ad-retention">Retention by start week</h2>
        <p className="small muted">Clubs active in each week after they started. Blank weeks have not happened yet.</p>
        <div className="tbl-wrap"><table className="tbl ad-tbl ad-cohort" aria-label="Retention by start week">
          <thead><tr><th scope="col">Started</th><th scope="col">Clubs</th>{s.cohorts[0]?.active.map((_, k) => <th key={k} scope="col">W{k}</th>)}</tr></thead>
          <tbody>{[...s.cohorts].reverse().map(row => <tr key={row.week}>
            <td>{short(row.week)}</td><td>{row.clubs}</td>
            {row.active.map((n, k) => <td key={k}>{n === null || row.clubs === 0 ? "" : pct(n, row.clubs)}</td>)}
          </tr>)}</tbody>
        </table></div>
      </section>
    </div>

    <div className="ad-two">
      <section className="card" aria-labelledby="ad-features">
        <h2 id="ad-features">Feature use</h2>
        <div className="tbl-wrap"><table className="tbl ad-tbl" aria-label="Feature use">
          <thead><tr><th scope="col">What</th><th scope="col">Last 30 days</th><th scope="col">All time</th></tr></thead>
          <tbody>{s.engagement.map(e => <tr key={e.key}><td>{e.label}</td><td>{e.last30}</td><td>{e.total}</td></tr>)}</tbody>
        </table></div>
        <p className="small muted">{s.emailsFailed30 ? `${s.emailsFailed30} emails failed to send in the last 30 days.` : "No email failed to send in the last 30 days."} Email opens and clicks are not tracked.</p>
      </section>
      <section className="card" aria-labelledby="ad-billing">
        <h2 id="ad-billing">Billing (estimate)</h2>
        <p className="small muted">From each real club's start date: free for {FREE_DAYS} days, invoice on day {FREE_DAYS}, due {DUE_DAYS} days later. Priced as One semester ({money(SEMESTER_PROMO_PRICE)} before July 1, 2027, then {money(SEMESTER_PRICE)}); One academic year is {money(YEAR_PRICE)}. No plan or payment is recorded yet.</p>
        <div className="ad-tiles">
          <Tile value={String(m.billing.inTrial)} label="In free period" note={`${money(m.billing.estimatedPipeline)} if all stay`} />
          <Tile value={String(m.billing.invoicesNext30)} label="Invoices in next 30 days" />
          <Tile value={String(m.billing.pastInvoice)} label="Past day 60" note={`${m.billing.pastDue} past the due date`} />
        </div>
      </section>
    </div>

    <section className="card" aria-labelledby="ad-clubs">
      <h2 id="ad-clubs">Clubs</h2>
      {!s.rows.length ? <p>No clubs yet.</p> : <div className="tbl-wrap"><table className="tbl ad-tbl" aria-label="Clubs" data-testid="admin-business-rows">
        <thead><tr><th scope="col">Club</th><th scope="col">School</th><th scope="col">Started</th><th scope="col">Setup</th><th scope="col">Seats joined</th>
          <th scope="col">Events</th><th scope="col">Open tasks</th><th scope="col">Overdue</th><th scope="col">Done</th><th scope="col">Last active</th>
          <th scope="col">Billing</th><th scope="col">Invoice on</th><th scope="col">Due</th></tr></thead>
        <tbody>{s.rows.map(r => <tr key={r.key}>
          <td>{r.isTest ? `${r.name} (test)` : r.name}</td><td>{r.school}</td><td>{short(r.createdOn)} <span className="muted">· day {r.ageDays}</span></td>
          <td>{r.setupDone ? "Done" : "Not yet"}</td><td>{r.joined} / {r.officers}</td><td>{r.events}</td><td>{r.tasksOpen}</td><td>{r.overdue}</td><td>{r.tasksDone}</td>
          <td>{when(r.lastActive)}</td>
          <td>{r.isTest ? "Test club" : PHASES[r.billing.phase]}</td><td>{r.isTest ? "—" : short(r.billing.invoiceOn)}</td><td>{r.isTest ? "—" : short(r.billing.dueOn)}</td>
        </tr>)}</tbody>
      </table></div>}
      {s.clubs.bySchool.length > 1 && <p className="small muted">By school: {s.clubs.bySchool.map(x => `${x.name} ${x.count}`).join(" · ")}</p>}
    </section>

    <div className="ad-two">
      <section className="card" aria-labelledby="ad-demo">
        <h2 id="ad-demo">Public demo</h2>
        {!m.demo ? <p className="small muted">Demo counts could not be read.</p> : <>
          <div className="ad-tiles">
            <Tile value={String(m.demo.last7)} label="Demo AI answers, 7 days" note={`${m.demo.last30} in 30 days`} />
            <Tile value={m.demo.visitors === null ? "—" : String(m.demo.visitors)} label="Demo visitors who used AI" note="All time" />
          </div>
          <Columns label="Demo AI answers per day" data={m.demo.days.map(d => ({ key: d.day, label: short(d.day), value: d.answers }))} />
        </>}
      </section>
      <section className="card" aria-labelledby="ad-gaps">
        <h2 id="ad-gaps">Not tracked yet</h2>
        <ul className="small">{NOT_TRACKED.map(item => <li key={item}>{item}</li>)}</ul>
        {m.pilot && <p className="small muted">Usage pilot: {m.pilot.clubs} clubs enrolled, {m.pilot.consents} members opted in.</p>}
      </section>
    </div>
  </div>
}
