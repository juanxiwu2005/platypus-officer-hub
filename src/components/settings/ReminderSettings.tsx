import { useEffect, useRef, useState } from "react"
import { Link, useSearchParams } from "react-router-dom"
import { useStore, useViewer } from "../../data/store"
import type { ReminderRule, ReminderRuleAnchor } from "../../data/types"
import { CLUB_BUFFER_RANGE, PERSON_WEEKLY_EMAIL_LIMIT, TASK_DUE_RANGE, clubTaskDueDays } from "../../data/settingsDefaults"
import { ConfirmDialog } from "../workflowLibrary/ConfirmDialog"
import { addDays } from "../../lib/dates"
import {
  datedReminderRules, MAX_REMINDER_OFFSET, MAX_REMINDER_RULES, personalDelay, planningTarget, REMINDER_ANCHORS, REMINDER_EXAMPLE,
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
  const { state, trySave, getState } = useStore()
  const { person } = useViewer()
  const readOnly = useManagedBy("reminders.edit")
  const settings = state.org.settings
  const enabled = settings.reminderMode === "auto_email"
  const [confirm, setConfirm] = useState(false)
  const [modeError, setModeError] = useState("")
  const [params] = useSearchParams()
  const switchGroup = useRef<HTMLDivElement>(null)
  useEffect(() => { if (params.has("reminders")) switchGroup.current?.scrollIntoView?.({ block: "center" }) }, [])

  const saved: TimelineDraft = { reminderRules: reminderRulesOf(settings), planningBufferDays: settings.planningBufferDays ?? settings.clubBufferBusinessDays, taskDueDays: clubTaskDueDays(settings) }
  const { value, set, status } = useSectionSave({
    saved,
    save: draft => {
      const current = getState().org.settings
      const dueChanged = draft.taskDueDays !== clubTaskDueDays(current)
      return trySave({ type: "saveClubRules", rules: {
        ...(dueChanged ? { taskDueDays: draft.taskDueDays } : {}),
        ...(dueChanged || JSON.stringify(draft.reminderRules) !== JSON.stringify(reminderRulesOf(current)) ? { reminderRules: draft.reminderRules } : {}),
        ...(draft.planningBufferDays !== (current.planningBufferDays ?? current.clubBufferBusinessDays) ? { planningBufferDays: draft.planningBufferDays } : {}),
      } })
    },
  })
  const saveMode = (on: boolean) => {
    const result = trySave({ type: "saveClubRules", rules: { reminderMode: on ? "auto_email" : "review_then_auto" } })
    setModeError(result.ok ? "" : result.message)
    if (result.ok || !on) setConfirm(false)
  }

  const longestLead = Math.max(0, ...value.reminderRules.map(rule => rule.anchor === "before_due" ? rule.days : 0))
  const firstReminder = addDays(REMINDER_EXAMPLE.due, -longestLead)
  const created = firstReminder < REMINDER_EXAMPLE.created ? firstReminder : REMINDER_EXAMPLE.created
  const dates = { ...REMINDER_EXAMPLE, created, delay: personalDelay(person.latestStartReminderDelay) }
  const resolved = datedReminderRules(value.reminderRules, dates)
  const combinedWithDue = resolved.some(item => item.rule.anchor === "due") && resolved.some(item => item.rule.anchor === "latest_start" && item.day === dates.due)
  const displayOrder = [...resolved.map(r => r.rule), ...value.reminderRules.filter(rule => !resolved.some(r => r.rule.id === rule.id))]
  const labels = new Map(displayOrder.map((rule, i) => [rule.id, ruleName(i)]))
  const [adding, setAdding] = useState(false)
  const add = (anchor: ReminderRuleAnchor) => {
    const days = anchor === "before_due" ? 3 : anchor === "overdue" ? 1 : 0
    const rule = { id: crypto.randomUUID(), anchor, days }
    set(current => ({ ...current, reminderRules: [...current.reminderRules, rule] }), true)
    setAdding(false)
  }
  const changeOffset = (id: string, days: number) => {
    set(current => ({ ...current, reminderRules: current.reminderRules.map(rule => rule.id === id ? { ...rule, days } : rule) }), true)
  }
  const remove = (id: string) => set(current => ({ ...current, reminderRules: current.reminderRules.filter(rule => rule.id !== id) }), true)

  return <SettingsSection title="Reminders" status={status} readOnly={readOnly} testId="reminder-settings">
    <div className="st-group" ref={switchGroup}>
      <label className="switch">
        <input type="checkbox" role="switch" checked={enabled} data-testid="settings-reminder-mode"
          onChange={() => enabled ? saveMode(false) : setConfirm(true)} />
        Send reminders automatically
      </label>
      <p className="st-line">{enabled ? "Preview records reminders automatically without sending email." : "Open a draft and send the email yourself."}</p>
      {modeError && !confirm && <p role="alert">{modeError}</p>}
      {confirm && !readOnly && <ConfirmDialog danger title="Turn on automatic reminders?"
        message={modeError || "Reminders will run without your review. Preview records each reminder as a simulation."}
        confirmLabel="Turn on automatic sending" onConfirm={() => saveMode(true)} onCancel={() => { setModeError(""); setConfirm(false) }} />}
      <p className="st-line" data-testid="reminder-plan-settings">Up to {PERSON_WEEKLY_EMAIL_LIMIT} reminder emails per person a week. <Link to="/">Review plan</Link></p>
    </div>
    <SettingsGroup title="Reminder timeline" testId="reminder-timeline-group">
      <div className="rr-buffer">
        <label>Planning buffer <select value={value.planningBufferDays} onChange={e => {
          const days = Number(e.target.value)
          set(current => ({ ...current, planningBufferDays: days }), true)
        }}>
          {Array.from({ length: CLUB_BUFFER_RANGE.max + 1 }, (_, days) => <option value={days} key={days}>{days} working {days === 1 ? "day" : "days"}</option>)}
        </select></label>
        <p className="st-line">Due {weekday(dates.due)} · Aim to finish {weekday(planningTarget(dates.due, value.planningBufferDays))}</p>
      </div>
      {dates.delay > 0 && <p className="st-line">Your latest-start reminder delay is {dates.delay} calendar {dates.delay === 1 ? "day" : "days"}. <Link to="/settings?tab=me">About Me</Link></p>}
      <ReminderRuleTimeline dates={dates} resolved={resolved} labels={labels} changeOffset={changeOffset} readOnly={!!readOnly} />
      {combinedWithDue && <p className="st-line">The due-day reminder also covers latest start on {weekday(dates.due)}.</p>}
      <div className="rr-rules" aria-label="Reminder rules">
        {displayOrder.map(rule => <div key={rule.id} className="rr-rule">
          <span><b>{labels.get(rule.id)}</b> · {REMINDER_ANCHORS[rule.anchor]}{!resolved.some(item => item.rule.id === rule.id) && <small> · After the example due date</small>}</span>
          {offsetAnchor(rule.anchor) && <select value={rule.days} aria-label={`${labels.get(rule.id)} offset`}
            onChange={e => changeOffset(rule.id, Number(e.target.value))}>
            {Array.from({ length: MAX_REMINDER_OFFSET }, (_, i) => i + 1).map(days => <option key={days} value={days}>{days} {days === 1 ? "day" : "days"}</option>)}
          </select>}
          <button className="btn small" type="button" aria-label={`Remove ${labels.get(rule.id)?.toLowerCase()}`} onClick={() => remove(rule.id)}>Remove</button>
        </div>)}
      </div>
      {adding ? <div className="action-row">
        <label>Reminder timing <select value="" onChange={event => add(event.target.value as ReminderRuleAnchor)}>
          <option value="" disabled>Choose a time</option>
          {anchorKeys.map(anchor => <option key={anchor} value={anchor} disabled={!offsetAnchor(anchor) && value.reminderRules.some(rule => rule.anchor === anchor)}>{REMINDER_ANCHORS[anchor]}</option>)}
        </select></label>
        <button className="btn small" type="button" onClick={() => setAdding(false)}>Cancel</button>
      </div> : <button className="btn small" type="button" disabled={value.reminderRules.length >= MAX_REMINDER_RULES} onClick={() => setAdding(true)}>Add reminder</button>}
    </SettingsGroup>
    <details className="st-group">
      <summary>Task defaults</summary>
      <label>Default due date for new tasks <select value={value.taskDueDays} onChange={event => {
        const days = Number(event.target.value)
        set(current => ({ ...current, taskDueDays: days }), true)
      }}>
        {Array.from({ length: TASK_DUE_RANGE.max - TASK_DUE_RANGE.min + 1 }, (_, i) => i + TASK_DUE_RANGE.min).map(days => <option value={days} key={days}>{days} calendar days</option>)}
      </select></label>
    </details>
  </SettingsSection>
}
