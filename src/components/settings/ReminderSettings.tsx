import { useEffect, useRef, useState } from "react"
import { Link, useSearchParams } from "react-router-dom"
import { useOptionalRail } from "../rail/RailContext"
import { useStore } from "../../data/store"
import { serverBuild } from "../../server/session"
import type { ReminderRule, ReminderRuleAnchor } from "../../data/types"
import { CLUB_BUFFER_RANGE, PERSON_WEEKLY_EMAIL_LIMIT, TASK_DUE_RANGE, clubTaskDueDays } from "../../data/settingsDefaults"
import { ConfirmDialog } from "../workflowLibrary/ConfirmDialog"
import { addDays } from "../../lib/dates"
import {
  datedReminderRules, MAX_REMINDER_OFFSET, MAX_REMINDER_RULES, planningTarget, REMINDER_ANCHORS, REMINDER_EXAMPLE,
  reminderRulesOf, weekday,
} from "../../reminders/timing"
import { useManagedBy } from "./ManagedBy"
import { SettingsGroup, SettingsSection } from "./SettingsSection"
import { useSectionSave } from "./useSectionSave"
import { ReminderRuleTimeline } from "./ReminderRuleTimeline"

type TimelineDraft = { reminderRules: ReminderRule[]; planningBufferDays: number; taskDueDays: number }
const offsetAnchor = (anchor: ReminderRuleAnchor) => anchor === "before_due" || anchor === "overdue"
const anchorKeys = Object.keys(REMINDER_ANCHORS) as ReminderRuleAnchor[]
const names = ["First", "Second", "Third", "Fourth", "Fifth", "Sixth", "Seventh", "Eighth", "Ninth", "Tenth"]
const ruleName = (index: number) => index < names.length ? `${names[index]} reminder` : `Reminder ${index + 1}`

export default function ReminderSettings() {
  const { state, confirmSave, getState, confirmDispatch } = useStore()
  const rail = useOptionalRail()
  const readOnly = useManagedBy("reminders.edit")
  const settings = state.org.settings
  const enabled = settings.reminderMode === "auto_email"
  const [confirm, setConfirm] = useState<boolean | null>(null)
  const [savingMode, setSavingMode] = useState(false)
  const [modeError, setModeError] = useState("")
  const [params] = useSearchParams()
  const switchGroup = useRef<HTMLDivElement>(null)
  useEffect(() => { if (params.has("reminders")) switchGroup.current?.scrollIntoView?.({ block: "center" }) }, [])

  const saved: TimelineDraft = { reminderRules: reminderRulesOf(settings), planningBufferDays: settings.planningBufferDays ?? settings.clubBufferBusinessDays, taskDueDays: clubTaskDueDays(settings) }
  const { value, set, status } = useSectionSave({
    saved, recoveryKey: !readOnly ? "reminder-timeline" : undefined,
    save: draft => {
      const current = getState().org.settings
      const dueChanged = draft.taskDueDays !== clubTaskDueDays(current)
      return confirmSave({ type: "saveClubRules", rules: {
        ...(dueChanged ? { taskDueDays: draft.taskDueDays } : {}),
        ...(dueChanged || JSON.stringify(draft.reminderRules) !== JSON.stringify(reminderRulesOf(current)) ? { reminderRules: draft.reminderRules } : {}),
        ...(draft.planningBufferDays !== (current.planningBufferDays ?? current.clubBufferBusinessDays) ? { planningBufferDays: draft.planningBufferDays } : {}),
      } })
    },
  })
  const saveMode = async (on: boolean) => {
    if (savingMode) return
    setSavingMode(true)
    const result = await confirmDispatch({ type: "saveClubRules", rules: { reminderMode: on ? "auto_email" : "review_then_auto" } })
    setSavingMode(false)
    setModeError(result ? "" : "Could not save the sending mode. Try again.")
    if (result) setConfirm(null)
  }

  const longestLead = Math.max(0, ...value.reminderRules.map(rule => rule.anchor === "before_due" ? rule.days : 0))
  const firstReminder = addDays(REMINDER_EXAMPLE.due, -longestLead)
  const created = firstReminder < REMINDER_EXAMPLE.created ? firstReminder : REMINDER_EXAMPLE.created
  const dates = { ...REMINDER_EXAMPLE, created, delay: 0 }
  const resolved = datedReminderRules(value.reminderRules, dates)
  const combinedWithDue = resolved.some(item => item.rule.anchor === "due") && resolved.some(item => item.rule.anchor === "latest_start" && item.day === dates.due)
  const displayOrder = [...resolved.map(r => r.rule), ...value.reminderRules.filter(rule => !resolved.some(r => r.rule.id === rule.id))]
  const labels = new Map(displayOrder.map((rule, i) => [rule.id, ruleName(i)]))
  const shownRule = rail?.detail?.kind === "reminderRule" ? rail.detail : null
  const openRule = (id: string | null) => rail?.show({ kind: "reminderRule", id })
  const setDetail = rail?.setWorkflowDetail
  const closeDetail = rail?.closeDetail

  useEffect(() => {
    if (!shownRule || !setDetail) return
    const rule = value.reminderRules.find(item => item.id === shownRule.id)
    setDetail(<ReminderRuleDetails key={shownRule.id ?? "new"} rule={rule} rules={value.reminderRules}
      readOnly={!!readOnly} label={rule ? labels.get(rule.id) : "Add a reminder"}
      timingLabel={rule && resolved.find(item => item.rule.id === rule.id)?.day}
      save={next => {
        set(current => ({ ...current, reminderRules: rule ? current.reminderRules.map(item => item.id === rule.id ? next : item) : [...current.reminderRules, next] }), true)
        if (!rule) closeDetail?.()
      }}
      remove={rule ? () => {
        set(current => ({ ...current, reminderRules: current.reminderRules.filter(item => item.id !== rule.id) }), true)
        closeDetail?.()
      } : undefined} />)
    return () => setDetail(null)
  }, [shownRule, value.reminderRules, readOnly, dates.delay, setDetail, closeDetail])

  const changeOffset = (id: string, days: number) => {
    set(current => ({ ...current, reminderRules: current.reminderRules.map(rule => rule.id === id ? { ...rule, days } : rule) }), true)
  }

  return <SettingsSection title="Reminders" status={status} readOnly={readOnly} keepBodyInteractive testId="reminder-settings">
    <div className="st-group" ref={switchGroup}>
      <div className="rr-mode">
        <div>
          <h3>Automatic sending</h3>
          <p className="st-line">{enabled ? (serverBuild() ? "Platypus emails each person once a day, at the time they chose." : "This demo records reminders without sending email.") : "Review each email, then send it."}</p>
        </div>
        <label className="switch">
          <span className="sr-only">Send reminders automatically</span>
          <input type="checkbox" role="switch" checked={enabled} data-testid="settings-reminder-mode"
            disabled={!!readOnly} onChange={() => { setConfirm(!enabled); setModeError("") }} />
        </label>
      </div>
      {confirm !== null && !readOnly && <ConfirmDialog danger title={confirm ? "Turn on automatic reminders?" : "Turn off automatic reminders?"}
        message={modeError || (confirm ? (serverBuild() ? "Reminders will go out without your review: one email per person per day, at the time each person chose." : "This demo records each reminder without your review. It does not send email.") : "Queued automatic reminders will stop. You can prepare and send reminders yourself.")}
        confirmLabel={confirm ? "Turn on automatic sending" : "Turn off automatic sending"}
        busy={savingMode} onConfirm={() => void saveMode(confirm)} onCancel={() => { if (!savingMode) { setModeError(""); setConfirm(null) } }} />}
      <p className="st-line" data-testid="reminder-plan-settings">Up to {PERSON_WEEKLY_EMAIL_LIMIT} reminder emails per person a week. <Link to="/">Review plan</Link></p>
    </div>
    <SettingsGroup title="Reminder timeline" testId="reminder-timeline-group">
      <div className="rr-buffer">
        <label>Planning buffer <select disabled={!!readOnly} value={value.planningBufferDays} onChange={e => {
          const days = Number(e.target.value)
          set(current => ({ ...current, planningBufferDays: days }), true)
        }}>
          {Array.from({ length: CLUB_BUFFER_RANGE.max + 1 }, (_, days) => <option value={days} key={days}>{days} {days === 1 ? "day" : "days"}</option>)}
        </select></label>
        <p className="st-line">Due {weekday(dates.due)} · Aim to finish {weekday(planningTarget(dates.due, value.planningBufferDays))}</p>
      </div>
      {dates.delay > 0 && <p className="st-line">Your latest-start reminder delay is {dates.delay} calendar {dates.delay === 1 ? "day" : "days"}. <Link to="/settings?tab=me">About Me</Link></p>}
      <div className="rr-chart">
        <div className="rr-chart-actions">
          <button className="btn small" type="button" disabled={!!readOnly || value.reminderRules.length >= MAX_REMINDER_RULES}
            onClick={() => openRule(null)}>Add a reminder</button>
        </div>
        <ReminderRuleTimeline dates={dates} resolved={resolved} labels={labels} changeOffset={changeOffset} readOnly={!!readOnly}
          selected={shownRule?.id} onSelect={openRule} />
        {displayOrder.filter(rule => !resolved.some(item => item.rule.id === rule.id)).map(rule =>
          <button className="link rr-unscheduled" type="button" key={rule.id} onClick={() => openRule(rule.id)}>
            {labels.get(rule.id)} · Outside this example
          </button>)}
      </div>
      {combinedWithDue && <p className="st-line">The due-day reminder also covers latest start on {weekday(dates.due)}.</p>}
    </SettingsGroup>
    <details className="st-group">
      <summary>Task defaults</summary>
      <label>Default due date for new tasks <select disabled={!!readOnly} value={value.taskDueDays} onChange={event => {
        const days = Number(event.target.value)
        set(current => ({ ...current, taskDueDays: days }), true)
      }}>
        {Array.from({ length: TASK_DUE_RANGE.max - TASK_DUE_RANGE.min + 1 }, (_, i) => i + TASK_DUE_RANGE.min).map(days => <option value={days} key={days}>{days} calendar days</option>)}
      </select></label>
    </details>
  </SettingsSection>
}

function ReminderRuleDetails({ rule, rules, label, timingLabel, readOnly, save, remove }: {
  rule?: ReminderRule; rules: ReminderRule[]; label?: string; timingLabel?: string; readOnly: boolean
  save: (rule: ReminderRule) => void; remove?: () => void
}) {
  const [anchor, setAnchor] = useState<ReminderRuleAnchor | "">(rule?.anchor ?? "")
  const [days, setDays] = useState(rule?.days || 3)
  useEffect(() => { setAnchor(rule?.anchor ?? ""); setDays(rule?.days || 3) }, [rule?.anchor, rule?.days])
  const offset = anchor !== "" && offsetAnchor(anchor)
  return <section className="form-stack" aria-label={label} data-testid="reminder-rule-details">
    <h2>{label}</h2>
    {rule && <p className="st-line">{timingLabel ? `Example · ${weekday(timingLabel)}` : "Outside this example"}</p>}
    <form className="form-stack" onSubmit={event => {
      event.preventDefault()
      if (anchor && !readOnly) save({ id: rule?.id ?? crypto.randomUUID(), anchor, days: offset ? days : 0 })
    }}>
      <label>Reminder timing <select disabled={readOnly} value={anchor} onChange={event => {
        const next = event.target.value as ReminderRuleAnchor
        setAnchor(next)
        setDays(next === "overdue" ? 1 : 3)
      }}>
        <option value="" disabled>Choose a time</option>
        {anchorKeys.map(key => <option key={key} value={key} disabled={!offsetAnchor(key) && rules.some(item => item.id !== rule?.id && item.anchor === key)}>{REMINDER_ANCHORS[key]}</option>)}
      </select></label>
      {offset && <label>{label} offset <select disabled={readOnly} value={days} onChange={event => setDays(Number(event.target.value))}>
        {Array.from({ length: MAX_REMINDER_OFFSET }, (_, i) => i + 1).map(n => <option key={n} value={n}>{n} {n === 1 ? "day" : "days"}</option>)}
      </select></label>}
      {!readOnly && <div className="action-row">
        <button type="submit" className="btn btn-primary" disabled={!anchor}>{rule ? "Save reminder" : "Add reminder"}</button>
        {remove && <button type="button" className="btn" onClick={remove}>Remove reminder</button>}
      </div>}
    </form>
  </section>
}
