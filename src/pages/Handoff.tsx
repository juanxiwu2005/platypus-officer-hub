import { useEffect, useState, type CSSProperties } from "react"
import { isOfficer } from "../data/permissions"
import type { Successor } from "../data/handoff"
import { Link, Navigate, useSearchParams } from "react-router-dom"
import { PageHead } from "../components/Page"
import { useStore, useViewer } from "../data/store"
import { useRail } from "../components/rail/RailContext"
import { handbookFresh, handbookSources, sourceFingerprint, sanitizeHandbook, WEEK_ONE } from "../lib/handbook"
import { HANDBOOK_SECTIONS, localHandbook, sectionOf } from "../lib/handbookDraft"
import { roleDossier, type DossierBlock, type DossierRow } from "../lib/roleDossier"
import { handoffRisk } from "../lib/handoffRisk"
import { currentStep, handoffSteps, learnCounts, nextLine, presidentWaitsFor, visibleRoleIds } from "../lib/handoffSteps"
import { NewOfficerCard, QuestionsList, ReviewsPanel } from "./HandoffNewOfficer"
import { StarterQuestions } from "./HandoffRoleChanges"
import { aiMiss, aiWaitMs, callApi } from "../lib/api"
import { Feedback } from "../components/Feedback"
import { Avatar, Empty, Hover, Info, RISK_SHAPE, Ring, useStatusStyles, useTouch } from "../components/ui"
import { Bts, BtsRow } from "../components/Bts"
import { fmtShort } from "../lib/dates"
import { withSourceNames } from "../lib/sourceNames"
import type { HandbookSource, RoleHandoff } from "../data/types"

const DOSSIER_BLOCKS: { key: DossierBlock; label: string }[] = [
  { key: "calendar", label: "Calendar" }, { key: "inFlight", label: "In flight" }, { key: "people", label: "People" }, { key: "lessons", label: "Lessons" },
]
/** The same dot as the forecast's, with no hover card and no button of its own: it sits inside a Handoff card, which is already a button. The label is for screen readers. */
function RiskMark({ color, label }: { color: "green" | "yellow" | "red"; label: string }) {
  return <span className={`risk ${color}`} role="img" aria-label={label}><i aria-hidden="true"><svg viewBox="0 0 14 14" focusable="false">{RISK_SHAPE[color]}</svg></i></span>
}
/**
 * What goes to /api/handbook/draft: the outgoing officer's own words first, so the server's 100-record cap can never cut them off,
 * then the other records in their usual order. The server maps refs back to these ids, so order does not change any wording.
 */
export const draftPayload = (sources: HandbookSource[]) => [...sources.filter(s => s.kind === "interview"), ...sources.filter(s => s.kind !== "interview")].slice(0, 100).map(({ id, kind, text }) => ({ id, kind, text }))
const RISK_COLOR = { high: "red", medium: "yellow", low: "green" } as const
const STEPS = ["Interview", "Handbook", "Confirmed", "Approved", "Handed over", "First week", "Day 30"]
/** Seven checkpoints per role (kept for the record's own tests; the screen uses the six steps in src/lib/handoffSteps.ts). */
export function roleProgress(r: RoleHandoff | undefined): { done: number; stage: string } {
  if (!r) return { done: 0, stage: "Not started" }
  const flags = [r.interview.length > 0, r.entries.length > 0, r.confirmed, r.approved, r.completed, r.checks.length === WEEK_ONE.length, r.reviewed]
  const done = flags.filter(Boolean).length
  const next = flags.findIndex(f => !f)
  return { done, stage: next < 0 ? "Complete" : STEPS[next] }
}

/**
 * Handoff (Juanxi 2026-11-29): one card per role and nothing else. No season dates, no timeline, no Team | My path switch,
 * no team learning table. Each card says who acts next; the cards that need the viewer come first. The president and vice
 * president see every role; anyone else sees only the roles they hand over or take over. Study lives in Rules.
 */
export default function Handoff() {
  const { state } = useStore()
  const { canNudge } = useViewer()
  const rail = useRail()
  const statusStyles = useStatusStyles()
  const [params] = useSearchParams()
  // Old links to the former "My path" view open the study page in Rules.
  if (params.get("view") === "path" || params.get("station")) return <Navigate to="/rules?view=study" replace />
  const visible = new Set(visibleRoleIds(state, canNudge))
  const cards = state.roles.map((role, i) => { const steps = handoffSteps(state, role.id, canNudge); return { role, i, risk: handoffRisk(state, role.id), line: nextLine(state, steps), done: steps.filter(x => x.done).length } })
    .filter(c => visible.has(c.role.id))
    .sort((a, b) => Number(b.line.mine) - Number(a.line.mine) || Number(a.line.done) - Number(b.line.done) || b.risk.score - a.risk.score || a.i - b.i)
  return <>
    <PageHead path="/handoff" />
    {cards.length ? <section className="relay-grid" data-testid="role-handbooks" aria-label="Role handoffs">
      {cards.map(({ role, risk, line, done }) => {
        const r = state.handoffRoles.find(x => x.roleId === role.id)
        const out = state.people.find(p => p.id === (r?.outgoingId ?? role.holderId))
        const inc = state.people.find(p => p.id === r?.incomingId)
        return <button type="button" key={role.id} className="relay" onClick={() => rail.show({ kind: "handoff", roleId: role.id })}>
          <span className="relay-role">{role.displayName}</span><span className="sr-only"> handoff </span>
          <span className="relay-people">
            <Avatar name={out?.name} />
            <svg viewBox="0 0 40 12" aria-hidden="true"><path d="M2 6h32M28 1l6 5-6 5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
            <Avatar name={inc?.name} title={inc?.name ?? "Next officer not named yet"} />
          </span>
          <span className="relay-foot">{!line.done && <RiskMark color={RISK_COLOR[risk.level]} label={`Handover risk ${risk.level}: ${risk.reasons.join(", ")}`} />}<Ring value={done} max={6} size={34} label={`${done} of 6 steps`} /><span data-testid="handoff-next" className={`pill sm ${line.mine || line.done ? "" : "quiet"}`} style={{ "--pill": (line.done ? statusStyles.done : line.mine ? statusStyles.accepted : statusStyles.unclaimed).color } as CSSProperties}>{line.text}</span></span>
        </button>
      })}
    </section> : <Empty>Nothing to hand over for you right now. <Link to="/rules?view=study">Study the club rules</Link> any time.</Empty>}
    <BtsRow><Bts label="Rule engine">Six steps per role. A step is done when its record shows it: a next officer named, a confirmed handbook, six readings and 75 rule cards, a saved read-back, the handover, the day-30 check-in.</Bts></BtsRow>
  </>
}

/** One role's handoff in the rail: six steps, one per page with Back and Next (Juanxi 2026-11-29). */
export function HandoffRoleDetail({ roleId }: { roleId: string }) {
  const { state } = useStore()
  const role = state.roles.find(r => r.id === roleId)
  if (!role) return <Empty>This role no longer exists.</Empty>
  return <RolePanel roleId={roleId} record={state.handoffRoles.find(r => r.roleId === roleId)} />
}

/**
 * The role dossier (stage 4): four blocks worked out from the club's own records, any time, not only in handoff season. Every row says
 * what it comes from and opens the record. Leads-only contacts show only to people allowed to see them.
 */
function Dossier({ roleId, open = false }: { roleId: string; open?: boolean }) {
  const { state } = useStore()
  const rail = useRail()
  const d = roleDossier(state, roleId)
  const role = state.roles.find(r => r.id === roleId)
  const total = Object.values(d.blocks).flat().length
  // Dossier text names rule sources by ID ("(R03, R16)") because handbooks quote it word for word; the screen shows names.
  const openRow = (row: DossierRow) => row.contactId ? <button type="button" className="row-btn" onClick={() => rail.show({ kind: "partner", id: row.contactId! })}>{withSourceNames(row.text)}</button>
    : row.nodeId ? <Link to={`/tasks?node=${encodeURIComponent(row.nodeId)}`}>{withSourceNames(row.text)}</Link> : <span>{withSourceNames(row.text)}</span>
  // A role with no history yet opens its dossier: the starter questions are the one thing to do there.
  const fresh = !d.blocks.inFlight.length && !d.blocks.people.length
  return <details className="step-card dossier" open={open || fresh} data-testid="role-dossier">
    <summary><b>Role dossier</b> <span className="small muted">{total} records{d.gaps ? ` · ${d.gaps} gap${d.gaps === 1 ? "" : "s"}` : ""}</span></summary>
    {!!role?.formerNames?.length && <p className="small muted" data-testid="former-names">Formerly {role.formerNames.map(n => `${n.name} (until ${fmtShort(n.until)})`).join(", ")}</p>}
    {fresh && <StarterQuestions roleId={roleId} />}
    {DOSSIER_BLOCKS.map(({ key, label }) => <div key={key} data-testid={`dossier-${key}`}>
      <p className="small"><b>{label}</b> <span className="muted">{d.blocks[key].length}</span></p>
      {d.blocks[key].length ? <ul className="small">{d.blocks[key].slice(0, 6).map(row => <li key={row.id}>{openRow(row)}{row.gap && <span className="warn-text"> · gap</span>}</li>)}</ul>
        : <p className="small muted">{key === "lessons" ? "Nothing recorded yet." : key === "people" ? "No contacts owned by this role." : "None."}</p>}
      {d.blocks[key].length > 6 && <p className="small muted">and {d.blocks[key].length - 6} more</p>}
    </div>)}
  </details>
}

/** Starts the handoff for one role, without a club-wide season (a president action). */
function StartRole({ roleId, label = "Hand over this role" }: { roleId: string; label?: string }) {
  const { dispatch } = useStore(); const { canNudge } = useViewer()
  if (!canNudge) return null
  return <button type="button" className="btn btn-primary" onClick={() => dispatch({ type: "handoffAction", action: { kind: "startRole", roleId } })}>{label}</button>
}


function RolePanel({ roleId, record: r }: { roleId: string; record: RoleHandoff | undefined }) {
  const touch = useTouch()
  const { state, dispatch } = useStore(); const { canNudge } = useViewer()
  const role = state.roles.find(x => x.id === roleId)!
  const steps = handoffSteps(state, roleId, canNudge)
  const [at, setAt] = useState(() => currentStep(steps))
  // A role nobody holds has nobody to interview, so the president answers for it.
  const vacantRole = !role.holderId
  const self = !!r && (state.viewerId === r.outgoingId || (canNudge && vacantRole))
  const [interview, setInterview] = useState(r?.interview.join("\n") ?? ""), [name, setName] = useState(`Incoming ${role.displayName} (example)`), [who, setWho] = useState("new"), [busy, setBusy] = useState(false), [notice, setNotice] = useState("")
  // An answer to a question (or a read-back line) adds to the interview from outside this box; the box follows the record.
  const saved = r?.interview.join("\n") ?? ""
  useEffect(() => setInterview(saved), [saved])
  // A role left open has no "Nobody yet" choice any more, so a pick of it goes back to a new person.
  useEffect(() => { if (vacantRole && who === "open") setWho("new") }, [vacantRole, who])
  const sources = !r ? [] : r.completed ? r.sources : handbookSources(state, roleId), fresh = !!r && handbookFresh(r, sources)
  const act = (action: import("../data/handoff").HandoffAction) => dispatch({ type: "handoffAction", action })
  const nameOf = (id: string | null | undefined) => state.people.find(p => p.id === id)?.name
  const outgoing = nameOf(r?.outgoingId ?? role.holderId)
  const incoming = r?.incomingId ? nameOf(r.incomingId) : undefined
  const upcoming = roleDossier(state, roleId).blocks.calendar.filter(row => row.id.startsWith("deadline:"))
  const sourceOf = (id: string, text: string): HandbookSource => sources.find(s => s.id === id) ?? { id, kind: id.split(":")[0] as HandbookSource["kind"], text }
  const successor: Successor = who === "new" ? { kind: "new", name } : who === "open" ? { kind: "vacant" } : { kind: "existing", personId: who }
  const takesOver = who !== "new" && who !== "open"
  const vacated = takesOver ? state.roles.find(x => x.holderId === who && x.id !== roleId) : undefined
  const waitsFor = presidentWaitsFor(state, roleId)
  const learn = learnCounts(state, r?.incomingId ?? null)
  const sections = r ? HANDBOOK_SECTIONS.filter(sec => r.entries.some(e => sectionOf(sourceOf(e.sourceId, e.text)) === sec)) : []
  const step = steps[at]
  const actorName = step.actorId === state.viewerId ? "You" : nameOf(step.actorId) ?? (step.actor === "incoming" ? "The next officer" : step.actor === "president" ? "The president" : "The outgoing officer")
  /** Name the next officer; a role not in this round yet starts its handoff first. */
  function nameNext() {
    if (!r) act({ kind: "startRole", roleId })
    if (who !== "open") act({ kind: "setIncoming", roleId, successor: who === "new" ? { kind: "new", name } : { kind: "existing", personId: who } })
  }
  /**
   * The AI picks and orders source records; if it is off, too slow or fails, the app builds the handbook from the same
   * records itself (interview points, then open tasks), so the step never ends in a dead end. Both are labelled.
   */
  async function draft() {
    if (!r) return
    setBusy(true); setNotice("")
    const fingerprint = sourceFingerprint(sources)
    try {
      if (!state.aiEnabled) throw new Error("AI off")
      const result = await callApi<{ entries: unknown; model: string; provider: string; partial?: boolean }>("/handbook/draft", { sources: draftPayload(sources) }, aiWaitMs())
      const entries = sanitizeHandbook(result, sources)
      if (!entries.length) throw new Error("No sources")
      act({ kind: "draft", roleId, raw: { entries }, fingerprint, model: result.model, source: `AI-selected source extracts · ${result.provider}${result.partial ? " · reply was cut short, complete picks kept" : ""}` })
    } catch (e) {
      const why = !state.aiEnabled ? "off" : aiMiss(e)
      act({ kind: "draft", roleId, raw: localHandbook(sources), fingerprint, model: null, source: `Built from your sources · ${why === "off" ? "AI off" : why === "timeout" ? "AI didn't answer in time" : "AI unavailable"}` })
      setNotice(why === "off" ? "AI is off, so the app built this handbook from your sources." : `${why === "timeout" ? "The AI didn't answer in time" : "The AI couldn't draft it right now"}, so the app built this handbook from your sources. You can draft again later.`)
    } finally { setBusy(false) }
  }
  const waiting = (what: string) => <p className="small muted">Waiting on {actorName === "You" ? "you" : actorName}: {what}.</p>
  const notYet = <p className="small muted">Starts when the next officer is named.</p>
  const handbook = r && r.entries.length > 0 && <div data-testid="handbook-draft" className="form-stack">
    <p className="small muted">{r.source}{r.model ? ` · ${r.model}` : ""}</p>
    {!fresh && !r.completed && <p className="warn-text small">Sources changed. Draft again before confirming.</p>}
    {(() => {
      // The handbook reads in sections (interview, calendar, open work, people, lessons); the AI's order holds within each.
      let n = 0
      return HANDBOOK_SECTIONS.map(sec => {
        const rows = r.entries.filter(e => sectionOf(sourceOf(e.sourceId, e.text)) === sec)
        if (!rows.length) return null
        return <div key={sec}><p className="small"><b>{sec}</b></p><ol className="entries" start={n + 1}>{rows.map(entry => { n++; const source = sources.find(x => x.id === entry.sourceId); return <li key={entry.sourceId}><span>{withSourceNames(entry.text)}</span> <details className="src"><summary>Source {n}</summary><blockquote>{withSourceNames(source?.text ?? entry.text)}</blockquote>{source?.nodeId && <Link to={`/tasks?node=${encodeURIComponent(source.nodeId)}`}>Open task record</Link>}</details></li> })}</ol></div>
      })
    })()}
    <Feedback id={`handbook:${roleId}:${r.fingerprint}`} text={r.entries.map(e => e.text).join("\n")} />
  </div>

  return <section className="form-stack handbook" aria-label={`${role.displayName} handoff`}>
    <h2>{role.displayName} handoff</h2>
    <p className="small muted" data-testid="handoff-who">{outgoing ?? "Open role"} → {incoming ?? "next officer not named yet"}</p>
    <ol className="step-dots" aria-label="Steps">{steps.map((x, i) => <li key={x.id}><button type="button" aria-current={i === at ? "step" : undefined} aria-label={`Step ${i + 1}: ${x.title}${x.done ? ", done" : ""}`} className={x.done ? "done" : x.mine ? "mine" : ""} onClick={() => setAt(i)}>{i + 1}</button></li>)}</ol>

    <article className="step-card" data-testid={`step-${step.id}`}>
      <header><span className="step-n">{at + 1}</span><b>{step.title}</b>{step.done && <span className="small good-text">Done</span>}</header>
      <p className="small muted">{actorName === "You" ? "Your step" : `${actorName}'s step`}</p>

      {step.id === "name" && (r?.completed ? <p className="small">{r.incomingId ? <>Handed to <b>{incoming}</b>.</> : "Left open."}</p>
        : r?.incomingId ? <>
          <p className="small">Next officer: <b>{incoming}</b>. They can read the handbook and the open tasks now; the tasks stay with {outgoing ?? "the role"} until the handover.</p>
          {canNudge && <button type="button" className="btn small" onClick={() => act({ kind: "clearIncoming", roleId })}>Change next officer</button>}
        </> : canNudge ? <>
          <label className="field"><span>Who takes over?</span><select value={who} onChange={e => setWho(e.target.value)}>
            <option value="new">A new person</option>
            {state.people.filter(p => p.id !== r?.outgoingId && p.id !== role.holderId && !p.incomingFor).map(p => <option key={p.id} value={p.id}>{p.name} · {isOfficer(p) ? state.roles.find(x => x.id === p.roleId)?.displayName : "former officer"}</option>)}
            {role.fn !== "president" && !vacantRole && <option value="open">Nobody yet (leave it open)</option>}
          </select></label>
          {who === "new" && <label className="field"><span>Incoming officer name</span><input maxLength={80} value={name} onChange={e => setName(e.target.value)} /></label>}
          {takesOver && vacated && <p className="small warn-text">{vacated.displayName} will be open until someone takes it.</p>}
          {who === "open" ? <>{!r && <StartRole roleId={roleId} label="Start without a next officer" />}<p className="small muted">You can leave the role open when you hand over (step 5).</p></>
            : <button type="button" className="btn btn-primary small" disabled={who === "new" && !name.trim()} onClick={nameNext}>Name as next officer</button>}
        </> : waiting("naming the next officer"))}

      {step.id === "gaps" && (!r ? <>{canNudge ? <StartRole roleId={roleId} label="Start this role's handoff" /> : <p className="small muted">Starts when the president starts this role's handoff.</p>}<Dossier roleId={roleId} /></> : <>
        {self && !r.completed ? <>
          <QuestionsList record={r} />
          {/* The interview is sent to the AI to draft the handbook (netlify/functions/handbook-draft.mts), so the fictional-data warning stays visible. */}
          <p className="small muted" id={`interview-note-${roleId}`} data-testid="interview-fictional">Fictional only — never paste real transcripts or participant details.</p>
          <label className="field"><span className="small">Anything else the next officer should know? One point per line.</span>
            <textarea aria-label="Outgoing interview" aria-describedby={`interview-note-${roleId}`} maxLength={12000} rows={4} placeholder="One point per line" value={interview} onChange={e => setInterview(e.target.value)} /></label>
          <button type="button" className="btn small" onClick={() => act({ kind: "interview", roleId, lines: interview.split("\n") })}>Save</button>
        </> : !r.confirmed && waiting(steps[1].detail)}
        {(self || canNudge) && !r.completed && <button type="button" className="btn btn-primary" disabled={busy || interview !== r.interview.join("\n")} onClick={draft}>{busy ? "Drafting from sources…" : "Draft role handbook"}</button>}
        {notice && <p role="status" className="small">{notice}</p>}
        {handbook}
        {self && !r.completed && r.entries.length > 0 && <button type="button" className="btn" disabled={!fresh || r.confirmed} onClick={() => act({ kind: "confirm", roleId })}>{r.confirmed ? "Outgoing officer confirmed" : "Confirm as outgoing officer"}</button>}
        <Dossier roleId={roleId} />
      </>)}

      {step.id === "learn" && (!r?.incomingId ? notYet : <>
        <p className="small" data-testid="learn-counts">Readings {learn.read} of {learn.readings} · rule cards {learn.cards} of {learn.required}</p>
        <p className="small muted">Read the six school documents first, then flip the rule cards.</p>
        {r.incomingId === state.viewerId ? <Link className="btn btn-primary small" to="/rules?view=study">Open study</Link> : !step.done && waiting("reading and rule cards")}
      </>)}

      {step.id === "meet" && (!r || (!r.incomingId && !r.completed) ? notYet : <NewOfficerCard record={r} sections={sections} />)}

      {step.id === "handover" && (!r ? notYet : r.completed ? <>
        {r.incomingId ? <p className="good-text small">Handed to {nameOf(r.incomingId)}.</p> : <><p className="small">Left open: {role.displayName} has no officer yet.</p><StartRole roleId={roleId} label="Hand over to someone" /></>}
      </> : <>
        {!r.confirmed && <p className="small muted">Waiting on {outgoing ?? "the outgoing officer"} to confirm the handbook (step 2).</p>}
        {canNudge ? <>
          <button type="button" className="btn" disabled={!r.confirmed || !fresh || r.approved} onClick={() => act({ kind: "approve", roleId })}>{r.approved ? "President approved" : "Approve as president"}</button>
          {waitsFor.length > 0 && <p className="small warn-text" data-testid="president-last">Hand over {waitsFor.join(", ")} first. After this, {incoming ?? "the next president"} becomes president and approves the rest.</p>}
          {!r.incomingId && who === "open" && role.fn !== "president" && <p className="small muted">No next officer: the role is left open.</p>}
          <button type="button" className="btn btn-primary" disabled={!r.approved || waitsFor.length > 0 || (!r.incomingId && who !== "open")} onClick={() => act(r.incomingId ? { kind: "complete", roleId } : { kind: "complete", roleId, successor })}>Finish role handoff</button>
          <p className="small muted">{r.incomingId ? `${outgoing ?? "The outgoing officer"}'s open tasks move to ${incoming}, who takes each one with "I've got it".` : "Name the next officer in step 1 first, or choose to leave the role open."}</p>
        </> : waiting("approving and handing over")}
      </>)}

      {step.id === "first30" && (!r ? notYet : <>
        <p className="small"><b>First week</b> <span className="muted">{r.checks.length}/{WEEK_ONE.length}</span></p>
        {WEEK_ONE.map(item => <label key={item.id} className="check-label"><input type="checkbox" disabled={!r.completed || (!canNudge && state.viewerId !== r.incomingId)} checked={r.checks.includes(item.id)} onChange={() => act({ kind: "check", roleId, itemId: item.id })} />{touch ? <><span className="small">{item.text}</span><Info label={`Where "${item.text}" comes from`}>{item.source}</Info></> : <Hover card={item.source}><span className="small">{item.text}</span></Hover>}</label>)}
        {!r.completed && <p className="small muted">Opens after handover.</p>}
        {upcoming.length > 0 && <div data-testid="first-30-days"><p className="small"><b>Next 30 days</b></p><ul className="small">{upcoming.slice(0, 5).map(row => <li key={row.id}><Link to={`/tasks?node=${encodeURIComponent(row.nodeId!)}`}>{withSourceNames(row.text)}</Link></li>)}</ul></div>}
        <BtsRow><Bts label="Source">{[...new Set(WEEK_ONE.map(item => item.source))].join(" · ")}</Bts></BtsRow>
        {r.completed && <ReviewsPanel record={r} start={r.startDate ?? state.handoff?.from ?? state.today} />}
      </>)}
    </article>

    <nav className="action-row" aria-label="Step navigation">
      <button type="button" className="btn small" disabled={at === 0} onClick={() => setAt(at - 1)}>Back</button>
      <span className="small muted">Step {at + 1} of {steps.length}</span>
      <button type="button" className="btn small" disabled={at === steps.length - 1} onClick={() => setAt(at + 1)}>Next</button>
    </nav>
  </section>
}
