import { useEffect, useMemo, useRef, useState, type Ref } from "react"
import { useLocation, useNavigate } from "react-router-dom"
import { useStore } from "../../data/store"
import type { ChangeSet, DemoState, Event, EventChecks, EventDayCount } from "../../data/types"
import type { ChatCard } from "../../lib/assistant"
import { fmtLong, fmtShort } from "../../lib/dates"
import { FINALS, findPeriod } from "../../engine/calendar"
import { taskCalendarOffset, withEventDayCount } from "../../engine/workflowMilestones"
import { sanitizeOps, type CommandOp } from "../../lib/commands"
import { draftEventNodes, eventBlocked, previewNewEvent, validateReview, type HumanInputs } from "../../data/changeReview"
import { can } from "../../data/capabilities"
import { teamLeadChoices } from "../../data/teamLeads"
import { holdsSeat } from "../../data/seats"
import { sourceName } from "../../lib/sourceNames"
import { eventLengthChoices, findWorkflowTemplateVersion, usualEventDays } from "../../data/workflowTemplates"
import { answerQuestion, eventTaskPlan, normalizeAnswers, questionValue, templateQuestions, type EventTaskPlan, type Question } from "../../engine/eventQuestions"
import { initialWorkflowChoice, WorkflowTemplatePicker, type WorkflowChoice } from "./WorkflowTemplatePicker"

/*
 * The New event form and its "created" card. Loaded on demand from AskPanel, so the startup bundle does not carry the form.
 * Review option B (Juanxi 2026-11-28): Review event drafts the event and the chat shows it in the change list, with what it
 * would make (tasks, people, first due date). Nothing is saved and nobody gets a task until Create event is pressed there.
 * Creating goes through the same store path as every reviewed change (draftChanges, then reviewChange "applied"), so
 * validation, permissions, the pinned workflow version and the action log are unchanged.
 */

type FormCard = Extract<ChatCard, { kind: "form" }>
/** What the form returns to its owner: an error to show in the form, or nothing when it went through. */
export type PlanDone = (c: FormCard, workflowChoice?: WorkflowChoice, teamLeads?: Record<string, string>, eventDays?: EventDayCount) => string | null | void | Promise<string | null | void>

const FOOD: Record<Event["food"], string> = { none: "none", dining: "Sun Devil Dining", offsite: "outside caterer", onsite: "made on site", tbd: "yes" }

/** The chat line that records what the person sent, as before Option A. */
export const planSummary = (c: FormCard) => [c.prefill.name, c.date, `${c.prefill.headcount} people`, `food: ${c.prefill.food && c.prefill.food !== "none" ? FOOD[c.prefill.food] : "no"}`, c.prefill.speaker ? "guest speaker or performer" : null].filter(Boolean).join(" · ")

/**
 * The change set the form drafts, and the approval inputs that Create event will send: exactly what the change list sends
 * for a reviewed create_event. Checked against the current state first, so a problem shows in the form and nothing is drafted.
 */
export function eventFromForm(state: DemoState, c: FormCard, workflowChoice: WorkflowChoice | undefined, id: string, teamLeads?: Record<string, string>, eventDays?: EventDayCount): { error: string } | { changeSet: ChangeSet; op: CommandOp; human: HumanInputs } {
  if (!workflowChoice) return { error: "Choose a saved workflow version." }
  const op = sanitizeOps([{ ...c.prefill, op: "create_event" }], state)[0]
  if (!op || op.op !== "create_event") return { error: "These details no longer match your club's current plan. Check them and try again." }
  const human: HumanInputs = { date: c.date, buffered: false, workflowTemplateId: workflowChoice.templateId, workflowTemplateVersion: workflowChoice.templateVersion, ...(teamLeads ? { teamLeads } : {}), ...(eventDays ? { eventDays } : {}) }
  const problem = validateReview(state, op, human)
  if (problem) return { error: problem }
  return { op, human, changeSet: { id, sentence: `Plan ${op.name} on ${c.date}`, ops: [op], status: "pending", source: "Your details + the saved workflow", by: state.viewerId, workflowChoices: { 0: workflowChoice }, formInputs: { 0: { date: c.date, ...(teamLeads ? { teamLeads } : {}), ...(eventDays ? { eventDays } : {}) } } } }
}

/** What the form drafted: the change set that the chat now shows in the change list. */
export interface PlanResult { changeSetId: string; name: string; summary: string }

/** The form as it sits in the chat: Review event drafts the event, and the change list below it creates it. */
export default function PlanFormCard({ card, onCreated }: { card: FormCard; onCreated: (c: FormCard, result: PlanResult) => void }) {
  const { tryCommitPlan, getState } = useStore()
  return <PlanForm key={card.id} card={card} onDone={(c, workflowChoice, teamLeads, eventDays) => {
    const id = `change-${c.id}`
    const plan = eventFromForm(getState(), c, workflowChoice, id, teamLeads, eventDays)
    if ("error" in plan) return plan.error
    const finish = (saved: boolean) => {
      if (!saved) return "This event draft could not be saved. Try again."
      onCreated(c, { changeSetId: id, name: c.prefill.name ?? "", summary: planSummary(c) })
      return null
    }
    const result = tryCommitPlan([{ type: "draftChanges", changeSet: plan.changeSet }])
    return result instanceof Promise ? result.then(finish) : finish(result)
  }} />
}

/**
 * The event form: Event name, the saved workflow, Date and People, then the questions the chosen workflow version needs
 * ("This event has…", each fact asked once, owner decision Dec 3 2026), the fixed "ASU requirements", a preview of what the
 * answers make, and Details in the person's own words.
 */
/**
 * In Details (Events design A v2, 2026-12-02) the form creates the event itself: its button is Create event, a line under it
 * says what it would make, and Discard closes it. In Ask's chat it keeps Review event and the change list.
 */
export interface PlanFormMode { submitLabel: string; onDiscard: () => void; nameRef?: Ref<HTMLInputElement> }

export function PlanForm({ card, onDone, mode }: { card: FormCard; onDone: PlanDone; mode?: PlanFormMode }) {
  const { state } = useStore()
  const blocked = eventBlocked(state, "create"), allowed = !blocked
  const [f, setF] = useState({ name: card.prefill.name ?? "", type: card.prefill.type ?? (card.prefill.speaker ? "speaker" : "social"), headcount: card.prefill.headcount ?? 30, venue: card.prefill.venue ?? "campus", food: card.prefill.food ?? "none", funding: card.prefill.funding ?? "none", speaker: card.prefill.speaker ?? false, checks: card.prefill.checks ?? {} as EventChecks, customChecks: card.prefill.customChecks ?? {} as Record<string, boolean>, details: card.prefill.details ?? "" })
  const [date, setDate] = useState(card.date)
  const [workflowChoice, setWorkflowChoice] = useState(() => initialWorkflowChoice(state))
  const [error, setError] = useState("")
  const [submitted, setSubmitted] = useState(false)
  const [saving, setSaving] = useState(false)
  const completed = useRef(false)
  const errorBox = useRef<HTMLParagraphElement>(null)
  useEffect(() => { if (error) errorBox.current?.focus() }, [error])
  // Who leads each team this time (option A, Juanxi 2026-11-28): the lead gets the team's tasks and hands them out to teammates.
  const [leads, setLeads] = useState<Record<string, string>>({})
  // Fields the person changed are theirs; the assistant's later reading only fills the others.
  const touched = useRef(new Set<string>())
  const edit = (patch: Partial<typeof f>) => { Object.keys(patch).forEach(k => touched.current.add(k)); setF(prev => ({ ...prev, ...patch })) }
  const [filled, setFilled] = useState(false)
  useEffect(() => {
    const ai = card.ai
    if (!ai) return
    setF(prev => {
      const next = { ...prev }
      for (const k of ["name", "headcount", "food", "speaker", "venue", "funding", "type", "checks"] as const) {
        const v = ai[k]
        if (v !== undefined && v !== "" && !touched.current.has(k)) (next as Record<string, unknown>)[k] = v
      }
      if (ai.details && !touched.current.has("details")) next.details = prev.details && !ai.details.includes(prev.details) ? `${ai.details} ${prev.details}` : ai.details
      return next
    })
    setFilled(true)
  }, [card.ai])
  // The chosen version decides the questions; a fact it never uses is not asked and cannot add a task.
  const version = useMemo(() => workflowChoice ? findWorkflowTemplateVersion(state, workflowChoice.templateId, workflowChoice.templateVersion) : undefined, [state, workflowChoice])
  const questions = useMemo(() => templateQuestions(version ?? { kind: "custom", steps: [] }), [version])
  // How long this event lasts (DECISIONS §11.14): the chosen version's "Usually lasts" until the person picks one. Stored as the
  // event's own "Event lasts". The picker appears when the saved version accepts more than one length.
  const [pickedDays, setPickedDays] = useState<EventDayCount | null>(null)
  const lengths = useMemo(() => version ? eventLengthChoices(state, version) : [], [state, version])
  const eventDays = version && lengths.length > 1 ? (pickedDays && lengths.includes(pickedDays) ? pickedDays : usualEventDays(version)) : undefined
  const scopedChecks = useRef(new Map<string, Record<string, boolean>>())
  const changeWorkflow = (next: WorkflowChoice) => {
    const key = (choice: WorkflowChoice) => JSON.stringify([choice.templateId, choice.templateVersion])
    if (workflowChoice && key(workflowChoice) === key(next)) return
    if (workflowChoice) scopedChecks.current.set(key(workflowChoice), f.customChecks)
    setF(previous => ({ ...previous, customChecks: scopedChecks.current.get(key(next)) ?? {} }))
    setWorkflowChoice(next)
  }
  const answers = useMemo(() => normalizeAnswers(f, questions, version ?? {}), [f, questions, version])
  const fields = { ...f, ...answers }
  // The teams this event's tasks fall into, from the chosen workflow and the ticked checklists, with their members.
  const teams = useMemo(() => {
    if (!workflowChoice) return []
    const op = sanitizeOps([{ ...f, ...answers, name: f.name.trim() || "New event", details: undefined, op: "create_event" }], state)[0]
    if (!op) return []
    const human: HumanInputs = { date: /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= state.today ? date : state.today, workflowTemplateId: workflowChoice.templateId, workflowTemplateVersion: workflowChoice.templateVersion, ...(eventDays ? { eventDays } : {}) }
    return teamLeadChoices(state, draftEventNodes(state, op, human))
  }, [state, f, answers, date, workflowChoice, eventDays])
  // What these answers make from the chosen version: tasks, tasks not needed, and the waits that skip a task (skip-through).
  const plan = useMemo<EventTaskPlan | null>(() => version ? eventTaskPlan(version, { ...f, ...answers, id: "draft-event", name: f.name, date, goalId: null, playbookId: "seo-event", createdOn: state.today }) : null, [version, f, answers, date, state.today])
  const deadlinesMoving = useMemo(() => {
    const graph = version?.milestoneGraph
    if (!version || !graph?.deadlineGroups || !eventDays || eventDays === graph.eventDays.length || !plan) return 0
    const adjusted = withEventDayCount(version.steps, graph, eventDays)
    return plan.tasks.filter(task => taskCalendarOffset(graph, task.key) !== taskCalendarOffset(adjusted, task.key)).length
  }, [version, eventDays, plan])
  const chosenLeads = useMemo(() => Object.fromEntries(teams.flatMap(team => {
    const picked = leads[team.teamId]
    const lead = picked && (team.members.includes(picked) || team.others.includes(picked)) ? picked : team.defaultLeadId
    return lead ? [[team.teamId, lead]] : []
  })), [teams, leads])
  // What Create event would make, for the form in Details: the same preview the change list shows.
  const preview = useMemo(() => {
    if (!mode || !workflowChoice || !f.name.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date < state.today) return null
    const op = sanitizeOps([{ ...f, ...answers, name: f.name.trim(), details: undefined, op: "create_event" }], state)[0]
    const human: HumanInputs = { date, workflowTemplateId: workflowChoice.templateId, workflowTemplateVersion: workflowChoice.templateVersion, ...(eventDays ? { eventDays } : {}), teamLeads: chosenLeads }
    return op && !validateReview(state, op, human) ? previewNewEvent(state, op, human) : null
  }, [mode, state, f, answers, date, workflowChoice, eventDays, chosenLeads])
  if (card.done) return <div className="mini-card done"><b>{card.prefill.name}</b><span className="small muted">Sent for review · {fmtLong(card.date)}</span></div>
  const answer = (question: Question, value: string | boolean) => {
    const next = answerQuestion(f, question, value)
    edit(Object.fromEntries((["venue", "food", "funding", "speaker", "checks", "customChecks"] as const).filter(key => next[key] !== f[key]).map(key => [key, next[key]])))
  }
  const hasConditionSettings = !!version?.eventQuestionSettings?.length
  const rendersAsSelect = (question: Question) => question.kind === "select"
    && !(hasConditionSettings && question.id === "food" && question.options?.length === 2)
  const control = (question: Question) => rendersAsSelect(question)
    ? <label key={question.id}>{question.label}<select aria-label={question.label} value={String(questionValue(question, fields))} onChange={e => answer(question, e.target.value)}>{question.options!.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
    : <label key={question.id} className="check-chip"><input type="checkbox" checked={questionValue(question, fields) === (question.kind === "select" ? "yes" : true)}
      onChange={e => answer(question, question.kind === "select" ? e.target.checked ? "yes" : "no" : e.target.checked)} />{question.label}</label>
  const group = (list: Question[]) => <>
    {list.some(question => question.kind === "select") && <div className="form-3">{list.filter(question => question.kind === "select").map(control)}</div>}
    {list.some(question => question.kind === "boolean") && <div className="check-chips">{list.filter(question => question.kind === "boolean").map(control)}</div>}
  </>
  // An authored order is preserved across both selects and chips.
  const orderedGroup = (list: Question[]) => {
    const blocks: Question[][] = []
    for (const question of list) {
      const last = blocks.at(-1)
      if (last && rendersAsSelect(last[0]) === rendersAsSelect(question)) last.push(question)
      else blocks.push([question])
    }
    return blocks.map(block => <div key={block[0].id} className={rendersAsSelect(block[0]) ? "form-3" : "check-chips"}>{block.map(control)}</div>)
  }
  const common = questions.workflow.filter(question => question.common !== false)
  const more = questions.workflow.filter(question => question.common === false)
  const titles = (refs: { title: string }[]) => refs.map(ref => ref.title).join(", ")
  const waitKey = (item: { task: { key: string }; skipped: { key: string } }) => `${item.task.key}>${item.skipped.key}`
  const flaggedKeys = new Set(plan?.flagged.map(waitKey))
  const rewired = plan?.rewired.filter(item => !flaggedKeys.has(waitKey(item))) ?? []
  const finals = /^\d{4}-\d{2}-\d{2}$/.test(date) ? findPeriod(date, FINALS) : null
  const nameOf = (id: string) => state.people.find(p => p.id === id)?.name ?? "Unknown"
  const leadName = (id: string) => holdsSeat(state, id) ? nameOf(id) : `${nameOf(id)} (not joined yet)`
  const leadless = teams.filter(team => !chosenLeads[team.teamId]).length
  const waitChanges = (plan?.flagged.length ?? 0) + rewired.length
  return <form className="mini-card plan-form" data-testid="plan-form" data-form-id={card.id} autoComplete="off" onSubmit={e => {
    e.preventDefault()
    if (completed.current) return
    if (blocked) return setError(blocked)
    if (!f.name.trim()) return setError("Give the event a name.")
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < state.today) return setError("Pick a date from today on.")
    if (!workflowChoice || !findWorkflowTemplateVersion(state, workflowChoice.templateId, workflowChoice.templateVersion)) return setError("Choose a saved workflow version.")
    const details = f.details.trim()
    completed.current = true
    const { customChecks, ...facts } = { ...f, ...answers }
    const result = onDone({ ...card, done: true, date, prefill: { ...facts, ...(Object.keys(customChecks).length ? { customChecks } : {}), name: f.name.trim(), details: details || undefined } }, workflowChoice, Object.keys(chosenLeads).length ? chosenLeads : undefined, eventDays)
    const finish = (problem: string | null | void) => {
      setSaving(false)
      if (problem) {
        completed.current = false
        setError(problem)
        errorBox.current?.focus()
      } else {
        setSubmitted(true)
        setError("")
      }
    }
    if (result instanceof Promise) {
      setSaving(true)
      setError("")
      void result.then(finish, () => finish("This event could not be saved. Try again."))
    } else finish(result)
  }}>
    <b>New event</b>
    {card.thinking && <p className="small muted" data-testid="ai-reading">Reading…</p>}
    {filled && <p className="small muted" data-testid="ai-filled">Filled from your message.</p>}
    <label>Event name<input ref={mode?.nameRef} name="platypus-event-title" autoComplete="off" value={f.name} maxLength={80} onChange={e => edit({ name: e.target.value })} placeholder="e.g. Founder Dinner" /></label>
    <WorkflowTemplatePicker state={state} value={workflowChoice} onChange={changeWorkflow} />
    <div className="form-3">
      <label>Date<input type="date" aria-label="Date" value={date} min={state.today} onChange={e => setDate(e.target.value)} /></label>
      <label>People<input type="number" min={1} max={5000} value={f.headcount} onChange={e => edit({ headcount: Number(e.target.value) })} /></label>
      {eventDays !== undefined && <div className="event-lasts" data-testid="event-lasts">
        <span id={`${card.id}-lasts`}>Event lasts</span>
        <div className="seg" role="group" aria-labelledby={`${card.id}-lasts`}>
          {lengths.map(count => <button key={count} type="button" aria-pressed={eventDays === count} onClick={() => setPickedDays(count)}>{count === 1 ? "1 day" : `${count} days`}</button>)}
        </div>
      </div>}
    </div>
    {deadlinesMoving > 0 && <p className="small muted">{deadlinesMoving} task {deadlinesMoving === 1 ? "deadline moves" : "deadlines move"} to fit this event length.</p>}
    {finals && <p className="small late-text" role="alert" data-testid="finals-warning">{fmtLong(date)} is during {finals.label}. ASU does not allow events then ({sourceName("R13")}).</p>}
    {questions.workflow.length > 0 && <fieldset className="event-has" data-testid="workflow-questions">
      <legend>This event has…</legend>
      {hasConditionSettings ? orderedGroup(common) : group(common)}
      {more.length > 0 && <details className="event-more-conditions" key={`${workflowChoice?.templateId}:${workflowChoice?.templateVersion}`} data-testid="more-event-conditions">
        <summary>More conditions</summary>
        {orderedGroup(more)}
      </details>}
    </fieldset>}
    <fieldset className="event-has" data-testid="school-questions">
      <legend>ASU requirements</legend>
      {group(questions.school)}
    </fieldset>
    {plan && <div className="question-preview small" data-testid="question-preview" aria-live="polite">
      <p className="muted" data-testid="question-preview-count">{`Creates ${plan.tasks.length} ${plan.tasks.length === 1 ? "task" : "tasks"}${plan.notNeeded.length ? ` · ${plan.notNeeded.length} not needed` : ""}`}</p>
      {/* The waits your answers change are secondary (Juanxi 2026-12-11): folded, one plain line each, no call to act. */}
      {waitChanges > 0 && <details className="plan-form-more" data-testid="wait-changes">
        <summary>{`${waitChanges} ${waitChanges === 1 ? "task waits" : "tasks wait"} differently for these answers`}</summary>
        {plan.flagged.length > 0 && <ul data-testid="flagged-waits">{plan.flagged.map(item => <li key={waitKey(item)}>{`${item.task.title} usually waits for ${item.skipped.title}, which this event skips.`}</li>)}</ul>}
        {rewired.length > 0 && <ul data-testid="rewired-waits">{rewired.map(item => <li key={waitKey(item)}>{item.waitsFor.length ? `${item.task.title} waits for ${titles(item.waitsFor)} instead of ${item.skipped.title}.` : `${item.task.title} no longer waits for ${item.skipped.title}.`}</li>)}</ul>}
      </details>}
    </div>}
    {/* Always open (Juanxi 2026-12-16): folded, it was easy to skip, and a team with no lead breaks its tasks later.
        This replaces the folded version of 2026-12-11. The count line stays as the section's heading. */}
    {teams.length > 0 && <fieldset className="team-leads" data-testid="team-leads" aria-label="Team leads">
        <legend data-testid="team-leads-count">{`Team leads · ${teams.length} ${teams.length === 1 ? "team" : "teams"}`}{leadless > 0 && <span className="late-text">{` · ${leadless} without a lead`}</span>}</legend>
        {teams.map(t => <div key={t.teamId} className="team-lead-row">
          {/* The name only: the step count does not help choose a lead (Juanxi 2026-12-02). */}
          <span className="team-lead-name">{t.name}</span>
          {/* Always a dropdown (Juanxi 2026-12-02): officers on the team first, then other officers, joined or not (2026-12-11). */}
          <label><span className="sr-only">{t.name} lead</span><select aria-label={`${t.name} lead`} value={chosenLeads[t.teamId] ?? ""} onChange={e => setLeads(prev => { const next = { ...prev }; if (e.target.value) next[t.teamId] = e.target.value; else delete next[t.teamId]; return next })}>
            {!t.defaultLeadId && <option value="">No lead yet</option>}
            {t.members.length > 0 && <optgroup label={`On ${t.name}`}>{t.members.map(id => <option key={id} value={id}>{leadName(id)}</option>)}</optgroup>}
            {t.others.length > 0 && <optgroup label="Other officers">{t.others.map(id => <option key={id} value={id}>{leadName(id)}</option>)}</optgroup>}
          </select></label>
        </div>)}
        {Object.values(chosenLeads).some(id => !holdsSeat(state, id)) && <p className="small muted" data-testid="unjoined-lead-note">A lead who has not joined yet can see their assigned tasks after joining.</p>}
      </fieldset>}
    <label>Details<textarea rows={3} maxLength={500} autoComplete="off" value={f.details} onChange={e => edit({ details: e.target.value })} placeholder="Describe the event, agenda, audience, venue needs, partners, supplies, accessibility needs, and anything a form or assistant should know." /></label>
    {blocked && <p className="small muted">{blocked}</p>}
    {error && <p ref={errorBox} className="small late-text" role="alert" tabIndex={-1}>{error}</p>}
    {mode && preview && <p className="small muted" data-testid="new-event-preview">{`Makes ${preview.tasks} ${preview.tasks === 1 ? "task" : "tasks"} for ${preview.people} ${preview.people === 1 ? "person" : "people"}${preview.firstDue ? `, first due ${fmtShort(preview.firstDue)}` : ""}.`}</p>}
    {mode
      ? <div className="action-row"><button className="btn btn-primary" type="submit" disabled={!allowed || submitted || saving}>{saving ? "Saving…" : mode.submitLabel}</button><button type="button" className="btn" disabled={saving} onClick={mode.onDiscard}>Discard</button></div>
      : <button className="btn btn-primary" type="submit" disabled={!allowed || submitted || saving}>{saving ? "Saving…" : "Review event"}</button>}
  </form>
}

/** The confirmation after Create event: the event's name, Open event, and Undo for its creator or a lead. */
export function CreatedCard({ card }: { card: Extract<ChatCard, { kind: "created" }> }) {
  const { state, dispatch } = useStore()
  const navigate = useNavigate()
  const location = useLocation()
  const change = state.changeSets.find(c => c.id === card.changeSetId)
  if (!change) return <p className="small muted">This event draft is no longer available.</p>
  const ev = state.events.find(e => e.id === card.eventId)
  const steps = state.nodes.filter(n => n.eventId === card.eventId && !n.clubTask).length
  const mayUndo = !change.undone && !!ev && (change.by === state.viewerId || can(state, "changes.approve"))
  const open = `/events?event=${encodeURIComponent(card.eventId)}`
  return <section className="mini-card created-card" aria-label="Event created" data-testid="event-created">
    <b>{change.undone ? `${card.name} removed` : `${ev?.name ?? card.name} created`}</b>
    <span className="small muted">{change.undone ? "Undone, with its tasks." : ev ? `${fmtLong(ev.date)} · ${steps} ${steps === 1 ? "step" : "steps"}` : "This event is no longer in the plan."}</span>
    {ev && !change.undone && <div className="action-row">
      <button type="button" className="btn small" onClick={() => navigate(open)}>Open event</button>
      {mayUndo && <button type="button" className="btn btn-quiet small" data-testid="undo-event" onClick={() => {
        dispatch({ type: "undoCreatedEvent", id: change.id })
        if (location.pathname === "/events" && new URLSearchParams(location.search).get("event") === card.eventId) navigate("/events")
      }}>Undo</button>}
    </div>}
  </section>
}
