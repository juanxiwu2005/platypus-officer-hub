import { useCallback, useEffect, useId, useState, type CSSProperties, type ReactNode } from "react"
import { EXPORT_ROW_LIMIT, type AdminSummary, type ExportKind } from "../usage/contract"
import type { AdminReport } from "../usage/admin"
import { fill, serverCopy } from "./copy"
import "../../styles/admin.css"

/**
 * The platform owner's usage page (#/admin; docs/usage-tracking/PLAN.md). It reads /api/admin/usage, which answers only a
 * platform admin. Numbers come from the database summary; this page only lays them out. No chart library: bars are CSS widths.
 */
const c = serverCopy.admin
const ENDPOINT = "/api/admin/usage"
const DAY_MS = 86_400_000
const KINDS: ExportKind[] = ["events", "sessions", "emails", "tasks"]

/** America/Phoenix has no daylight saving time: UTC-7 all year. */
const phoenixDay = (ms: number) => new Date(ms - 7 * 3_600_000).toISOString().slice(0, 10)
const shiftDay = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10)
const num = (n: number | null | undefined, digits = 0) => n === null || n === undefined || !Number.isFinite(n) ? "—" : n.toLocaleString("en-US", { maximumFractionDigits: digits })
const pct = (part: number, whole: number) => whole > 0 ? `${Math.round((part / whole) * 100)}%` : "—"

type Access = { kind: "loading" } | { kind: "denied" } | { kind: "failed"; message: string } | { kind: "admin"; email: string | null }
type Load = { kind: "loading" } | { kind: "failed"; message: string } | { kind: "ready"; summary: AdminSummary }

async function problemOf(res: Response): Promise<{ reason: string; message: string }> {
  const body = await res.json().catch(() => null) as { reason?: unknown; message?: unknown } | null
  const reason = typeof body?.reason === "string" ? body.reason : "unavailable"
  return { reason, message: reason === "not_set_up" ? c.notSetUp : c.failed }
}

export function AdminDashboard({ token, backHref = "#/" }: { token: () => Promise<string | null>; backHref?: string }) {
  const today = phoenixDay(Date.now())
  const [access, setAccess] = useState<Access>({ kind: "loading" })
  const [from, setFrom] = useState(() => shiftDay(today, -27))
  const [to, setTo] = useState(today)
  const [includeTest, setIncludeTest] = useState(false)
  const [club, setClub] = useState("")
  const [load, setLoad] = useState<Load>({ kind: "loading" })
  const [clubs, setClubs] = useState<{ id: string; name: string }[]>([])
  const [download, setDownload] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  const get = useCallback(async (params: Record<string, string>, signal?: AbortSignal) => {
    const bearer = await token()
    return fetch(`${ENDPOINT}?${new URLSearchParams(params)}`, { headers: bearer ? { authorization: `Bearer ${bearer}` } : {}, signal })
  }, [token])

  useEffect(() => {
    const controller = new AbortController()
    void (async () => {
      try {
        const res = await get({ view: "me" }, controller.signal)
        if (controller.signal.aborted) return
        if (res.status === 403) { setAccess({ kind: "denied" }); return }
        if (!res.ok) { setAccess({ kind: "failed", message: (await problemOf(res)).message }); return }
        const body = await res.json() as { email?: string | null }
        setAccess({ kind: "admin", email: body.email ?? null })
      } catch {
        if (!controller.signal.aborted) setAccess({ kind: "failed", message: c.failed })
      }
    })()
    return () => controller.abort()
  }, [get, attempt])

  const filters = useCallback((): Record<string, string> => ({
    from, to, ...(includeTest ? { test: "1" } : {}), ...(club ? { club } : {}),
  }), [from, to, includeTest, club])

  useEffect(() => {
    if (access.kind !== "admin" || !from || !to) return
    const controller = new AbortController()
    setLoad({ kind: "loading" })
    void (async () => {
      try {
        const res = await get({ view: "summary", ...filters() }, controller.signal)
        if (controller.signal.aborted) return
        if (!res.ok) { setLoad({ kind: "failed", message: (await problemOf(res)).message }); return }
        const body = await res.json() as { summary: AdminSummary }
        setLoad({ kind: "ready", summary: body.summary })
        // Keep the chosen club in the list even when the summary is filtered to it.
        if (!club) setClubs(body.summary.clubs.map(row => ({ id: row.clubId, name: row.isTest ? `${row.name} (${c.test})` : row.name })))
      } catch {
        if (!controller.signal.aborted) setLoad({ kind: "failed", message: c.failed })
      }
    })()
    return () => controller.abort()
  }, [access.kind, get, filters, from, to, club])

  const save = async (kind: ExportKind) => {
    const label = c.download[kind]
    setDownload(fill(c.downloading, { kind: label }))
    try {
      const res = await get({ view: "export", kind, ...filters() })
      if (!res.ok) throw new Error("export failed")
      const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? `platypus-usage-${kind}-${from}_${to}.csv`
      const url = URL.createObjectURL(await res.blob())
      const link = document.createElement("a")
      link.href = url
      link.download = name
      document.body.append(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 0)
      setDownload(res.headers.get("x-truncated") === "1" ? fill(c.truncated, { kind: label, limit: EXPORT_ROW_LIMIT.toLocaleString("en-US") }) : null)
    } catch {
      setDownload(fill(c.downloadFailed, { kind: label }))
    }
  }

  const head = <header className="admin-head">
    <h1>{c.title}</h1>
    <a className="btn" href={backHref} data-testid="admin-back">{c.back}</a>
  </header>

  if (access.kind !== "admin") return <div className="admin-page"><main id="main" className="admin-main">
    {head}
    {access.kind === "loading" && <p role="status">{c.loading}</p>}
    {access.kind === "denied" && <p role="alert" data-testid="admin-denied">{c.notAdmin}</p>}
    {access.kind === "failed" && <>
      <p role="alert">{access.message}</p>
      <button type="button" className="btn" onClick={() => setAttempt(n => n + 1)}>{c.retry}</button>
    </>}
  </main></div>

  return <div className="admin-page"><main id="main" className="admin-main" aria-busy={load.kind === "loading"}>
    {head}
    <section className="admin-card" aria-labelledby="admin-filters">
      <h2 id="admin-filters" className="admin-sr">{c.filters}</h2>
      <div className="admin-filters">
        <Labeled label={c.from}>{id => <input id={id} type="date" value={from} max={to} onChange={e => setFrom(e.target.value)} data-testid="admin-from" />}</Labeled>
        <Labeled label={c.to}>{id => <input id={id} type="date" value={to} min={from} onChange={e => setTo(e.target.value)} data-testid="admin-to" />}</Labeled>
        <Labeled label={c.club}>{id => <select id={id} value={club} onChange={e => setClub(e.target.value)} data-testid="admin-club">
          <option value="">{c.allClubs}</option>
          {clubs.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
        </select>}</Labeled>
        <label className="admin-check">
          <input type="checkbox" checked={includeTest} onChange={e => setIncludeTest(e.target.checked)} data-testid="admin-test" />
          {c.includeTest}
        </label>
      </div>
      <div className="admin-downloads" role="group" aria-label={c.downloads}>
        <span className="admin-muted">{c.downloads}</span>
        {KINDS.map(kind => <button key={kind} type="button" className="btn" onClick={() => void save(kind)} data-testid={`admin-csv-${kind}`}>{c.download[kind]}</button>)}
      </div>
      <p role="status" className="admin-muted admin-download-note">{download}</p>
    </section>

    <Reports get={get} includeTest={includeTest} club={club} />

    {load.kind === "loading" && <p role="status">{c.loading}</p>}
    {load.kind === "failed" && <p role="alert">{load.message}</p>}
    {load.kind === "ready" && <Report summary={load.summary} />}
  </main></div>
}

type ReportsLoad = { kind: "loading" } | { kind: "failed" } | { kind: "ready"; reports: AdminReport[]; truncated: boolean }

/** Every "This is wrong" report on Ask and Playbook answers across clubs, open ones first. The date range does not apply. */
function Reports({ get, includeTest, club }: { get: (params: Record<string, string>, signal?: AbortSignal) => Promise<Response>; includeTest: boolean; club: string }) {
  const [load, setLoad] = useState<ReportsLoad>({ kind: "loading" })
  const [showDone, setShowDone] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    setLoad({ kind: "loading" })
    void (async () => {
      try {
        const res = await get({ view: "reports", ...(includeTest ? { test: "1" } : {}), ...(club ? { club } : {}) }, controller.signal)
        if (controller.signal.aborted) return
        if (!res.ok) { setLoad({ kind: "failed" }); return }
        const body = await res.json() as { reports?: AdminReport[]; truncated?: boolean }
        setLoad({ kind: "ready", reports: body.reports ?? [], truncated: !!body.truncated })
      } catch {
        if (!controller.signal.aborted) setLoad({ kind: "failed" })
      }
    })()
    return () => controller.abort()
  }, [get, includeTest, club])
  const r = c.reports
  return <Section title={r.title} wide>
    {load.kind === "loading" && <p role="status">{c.loading}</p>}
    {load.kind === "failed" && <p role="alert">{c.failed}</p>}
    {load.kind === "ready" && (() => {
      const open = load.reports.filter(x => !x.done).length
      const shown = showDone ? load.reports : load.reports.filter(x => !x.done)
      return <>
        <p className="admin-muted" data-testid="admin-reports-count">{fill(r.count, { open: num(open), all: num(load.reports.length) })}{load.truncated ? ` ${r.truncated}` : ""}</p>
        <label className="admin-check">
          <input type="checkbox" checked={showDone} onChange={e => setShowDone(e.target.checked)} data-testid="admin-reports-done" />
          {r.showDone}
        </label>
        <Table caption={r.title} numeric={99} headers={[r.on, r.club, r.source, r.question, r.answer, r.why, r.status]}
          rows={shown.map(x => ({ key: `${x.clubId}/${x.source}/${x.id}`, cells: [
            x.on, x.isTest ? `${x.clubName} (${c.test})` : x.clubName, r.sources[x.source], x.question ?? "—", x.answer ?? "—",
            [x.reason ? r.reasons[x.reason as keyof typeof r.reasons] ?? x.reason : null, x.note].filter(Boolean).join(": ") || "—",
            x.done ? r.done : r.open,
          ] }))} />
      </>
    })()}
  </Section>
}

function Labeled({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId()
  return <div className="admin-field"><label htmlFor={id}>{label}</label>{children(id)}</div>
}

function Section({ title, children, wide = false }: { title: string; children: ReactNode; wide?: boolean }) {
  const id = useId()
  return <section className={`admin-card${wide ? " admin-wide" : ""}`} aria-labelledby={id}>
    <h2 id={id}>{title}</h2>
    {children}
  </section>
}

function Tiles({ items }: { items: { label: string; value: string }[] }) {
  return <dl className="admin-tiles">
    {items.map(item => <div key={item.label} className="admin-tile"><dt>{item.label}</dt><dd>{item.value}</dd></div>)}
  </dl>
}

/** Horizontal bars; each row also states its number in text, so the bar is decoration. */
function Bars({ rows }: { rows: { key: string; label: string; value: number; note?: string }[] }) {
  if (!rows.length) return <p className="admin-muted">{c.none}</p>
  const max = Math.max(1, ...rows.map(r => r.value))
  return <ul className="admin-bars">
    {rows.map(row => <li key={row.key}>
      <span className="admin-bar-label">{row.label}</span>
      <span className="admin-bar-track" aria-hidden="true"><span className="admin-bar-fill" style={{ width: `${(row.value / max) * 100}%` }} /></span>
      <span className="admin-bar-value">{num(row.value)}{row.note ? <span className="admin-muted"> · {row.note}</span> : null}</span>
    </li>)}
  </ul>
}

function Table({ caption, headers, rows, numeric }: { caption: string; headers: string[]; rows: { key: string; cells: ReactNode[] }[]; numeric: number }) {
  if (!rows.length) return <p className="admin-muted">{c.none}</p>
  return <div className="admin-scroll">
    <table className="tbl admin-table">
      <caption className="admin-sr">{caption}</caption>
      <thead><tr>{headers.map((h, i) => <th key={h} scope="col" className={i >= numeric ? "num" : undefined}>{h}</th>)}</tr></thead>
      <tbody>{rows.map(row => <tr key={row.key}>{row.cells.map((cell, i) => i === 0
        ? <th key="head" scope="row">{cell}</th>
        : <td key={headers[i]} className={i >= numeric ? "num" : undefined}>{cell}</td>)}</tr>)}</tbody>
    </table>
  </div>
}

function Report({ summary: s }: { summary: AdminSummary }) {
  const t = s.totals
  const e = s.email
  const funnel = [
    ["sent", e.sent], ["delivered", e.delivered], ["opened", e.opened], ["clicked", e.clicked], ["landed", e.landed], ["acted", e.actedWithin48h],
  ] as const
  const r = s.retention
  return <div className="admin-grid">
    <Section title={c.overview} wide>
      <Tiles items={[
        { label: c.tiles.clubs, value: num(t.clubs) },
        { label: c.tiles.activeUsers, value: num(t.activeUsers) },
        { label: c.tiles.sessions, value: num(t.sessions) },
        { label: c.tiles.activeMinutes, value: num(t.activeMinutes) },
        { label: c.tiles.medianSession, value: num(t.medianSessionActiveMinutes, 1) },
        { label: c.tiles.tasksDone, value: num(t.tasksDone) },
        { label: c.tiles.onTime, value: pct(t.tasksDoneOnTime, t.tasksDoneWithDeadline) },
      ]} />
    </Section>

    <Section title={c.weekly} wide>
      <Table caption={c.weekly} numeric={1} headers={[c.week, c.tiles.activeUsers, c.tiles.sessions, c.minutes, c.tiles.tasksDone]}
        rows={s.weekly.map(w => ({ key: w.week, cells: [w.week, num(w.activeUsers), num(w.sessions), num(w.activeMinutes), num(w.tasksDone)] }))} />
    </Section>

    <Section title={c.clubs} wide>
      <Table caption={c.clubs} numeric={1} headers={[c.club, c.members, c.tiles.activeUsers, c.tiles.sessions, c.minutes, c.tiles.tasksDone, c.tiles.onTime, c.lastSeen]}
        rows={s.clubs.map(row => ({ key: row.clubId, cells: [
          row.isTest ? `${row.name} (${c.test})` : row.name, num(row.members), num(row.activeUsers), num(row.sessions), num(row.activeMinutes),
          num(row.tasksDone), pct(row.tasksDoneOnTime, row.tasksDoneWithDeadline), row.lastSeen ? row.lastSeen.slice(0, 10) : "—",
        ] }))} />
    </Section>

    <Section title={c.pages}>
      <Bars rows={s.pages.map(p => ({ key: p.route, label: p.route, value: p.views, note: `${num(p.users)} ${c.users}` }))} />
    </Section>

    <Section title={c.features}>
      <Bars rows={s.features.map(f => ({ key: f.name, label: f.name, value: f.uses, note: `${num(f.users)} ${c.users}` }))} />
    </Section>

    <Section title={c.actions}>
      <Bars rows={s.actions.map(a => ({ key: a.type, label: a.type, value: a.count, note: `${num(a.users)} ${c.users}` }))} />
    </Section>

    <Section title={c.email}>
      <Bars rows={funnel.map(([key, value]) => ({ key, label: c.funnel[key], value, note: key === "sent" ? undefined : pct(value, e.sent) }))} />
      <p className="admin-muted">{c.opensNote} {fill(c.bounced, { bounced: num(e.bounced), complained: num(e.complained) })}</p>
    </Section>

    <Section title={c.taskFlow} wide>
      <Tiles items={[
        { label: c.assignToClaim, value: num(s.taskFlow.assignToClaimHoursMedian, 1) },
        { label: c.claimToDone, value: num(s.taskFlow.claimToDoneHoursMedian, 1) },
        { label: c.gap, value: num(s.taskFlow.gapBetweenActionsMinutesMedian, 1) },
      ]} />
      <Table caption={c.taskFlow} numeric={2} headers={[c.template, c.step, c.done, c.medianHours]}
        rows={s.taskFlow.steps.map((step, i) => ({ key: `${step.templateId ?? ""}/${step.stepKey ?? ""}/${i}`,
          cells: [step.templateId ?? "—", step.stepKey ?? "—", num(step.done), num(step.medianHoursToDone, 1)] }))} />
    </Section>

    <Section title={c.retention}>
      <Tiles items={[
        { label: c.cohort, value: num(r.cohortUsers) },
        { label: fill(c.day, { n: "1" }), value: pct(r.day1, r.cohortUsers) },
        { label: fill(c.day, { n: "7" }), value: pct(r.day7, r.cohortUsers) },
        { label: fill(c.day, { n: "14" }), value: pct(r.day14, r.cohortUsers) },
      ]} />
    </Section>

    <Section title={c.devices}>
      <Bars rows={s.devices.map(d => ({ key: d.device, label: d.device, value: d.users, note: c.users }))} />
    </Section>

    <Section title={c.hours} wide>
      <Heatmap hours={s.hours} />
    </Section>

    <Section title={c.onboarding} wide>
      <Tiles items={[
        { label: c.onboard.clubsCreated, value: num(s.onboarding.clubsCreated) },
        { label: c.onboard.membersJoined, value: num(s.onboarding.membersJoined) },
        { label: c.onboard.joinedAndClaimed, value: `${num(s.onboarding.joinedAndClaimed)} (${pct(s.onboarding.joinedAndClaimed, s.onboarding.membersJoined)})` },
        { label: c.onboard.joinedAndDone, value: `${num(s.onboarding.joinedAndDone)} (${pct(s.onboarding.joinedAndDone, s.onboarding.membersJoined)})` },
      ]} />
    </Section>
  </div>
}

const HOURS = Array.from({ length: 24 }, (_, h) => h)

/** 7 × 24 grid of event counts (dow 0 = Sunday, as Postgres counts it), with the same numbers in a table for screen readers. */
function Heatmap({ hours }: { hours: AdminSummary["hours"] }) {
  const grid = c.weekdays.map(() => HOURS.map(() => 0))
  for (const cell of hours) if (grid[cell.dow]?.[cell.hour] !== undefined) grid[cell.dow][cell.hour] += cell.events
  const max = Math.max(0, ...grid.flat())
  if (!max) return <p className="admin-muted">{c.none}</p>
  let peak = { dow: 0, hour: 0 }
  grid.forEach((row, dow) => row.forEach((n, hour) => { if (n > grid[peak.dow][peak.hour]) peak = { dow, hour } }))
  const label = fill(c.hoursLabel, { peak: `${c.weekdays[peak.dow]} ${String(peak.hour).padStart(2, "0")}:00` })
  return <>
    <div className="admin-heat" role="img" aria-label={label} data-testid="admin-heat">
      <span />
      {HOURS.map(h => <span key={`h${h}`} className="admin-heat-hour">{h % 6 === 0 ? h : ""}</span>)}
      {grid.map((row, dow) => <div key={c.weekdays[dow]} className="admin-heat-row">
        <span className="admin-heat-day">{c.weekdays[dow]}</span>
        {row.map((n, hour) => <span key={`c${hour}`} className="admin-heat-cell" style={{ "--heat": (n / max).toFixed(3) } as CSSProperties} title={`${c.weekdays[dow]} ${hour}:00 · ${n}`} />)}
      </div>)}
    </div>
    <p className="admin-muted">{label}</p>
    <details className="admin-details">
      <summary>{c.hoursTable}</summary>
      <div className="admin-scroll">
        <table className="tbl admin-table admin-heat-table">
          <caption className="admin-sr">{c.hours}</caption>
          <thead><tr><th scope="col">{c.hour}</th>{c.weekdays.map(d => <th key={d} scope="col" className="num">{d}</th>)}</tr></thead>
          <tbody>{HOURS.map(h => <tr key={h}><th scope="row">{String(h).padStart(2, "0")}:00</th>{grid.map((row, dow) => <td key={c.weekdays[dow]} className="num">{row[h]}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </details>
  </>
}
