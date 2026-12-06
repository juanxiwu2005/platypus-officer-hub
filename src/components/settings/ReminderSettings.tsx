import { useEffect, useRef, useState } from "react"
import { Link, useSearchParams } from "react-router-dom"
import { useStore } from "../../data/store"
import { mergeRules, validateDefaults, type ClubRules } from "../../data/settings"
import { MISSING_REMINDER_MODE_MEANS, PERSON_WEEKLY_EMAIL_LIMIT, RECOVERY_AFTER_OVERDUE_DAYS, currentReminderMode } from "../../data/settingsDefaults"
import { REMINDER_MODE_COPY, REMINDER_MODES, reminderModeTestId } from "../../data/reminderMode"
import type { ReminderMode } from "../../data/types"
import { fmtLong } from "../../lib/dates"
import { useManagedBy } from "./ManagedBy"
import { OptionCards, SettingsGroup, SettingsSection } from "./SettingsSection"
import { useSectionSave } from "./useSectionSave"
import { ReminderTimelineEditor, stageLabel, stageSwitchLabel, stageUnit } from "./ReminderTimelineEditor"
import {
  TIMELINE_EXAMPLE, TIMELINE_KEYS, recommendedTimeline, setTimeline, timelineChanges, timelineDates, timelineFromSettings, timelineLimits,
  timelineRules, timelineValue, toggleStage, type TimelineKey, type TimelineValues,
} from "./reminderTimeline"

/*
 * Settings › Reminders (Settings redesign, DECISIONS §7): how reminders go out (two modes, §7a) and one task's timeline, which is
 * the editor (§7b). The diagram and the list below it are one state: the list has each stage's switch and number, the diagram its
 * handle. A mode change needs confirmation; timeline choices, drags, arrow keys and switches save at once. A typed number saves
 * 500 ms after the last change. Saved as club
 * rules (`saveClubRules`): the club deadline (`clubBufferBusinessDays`), the start reminder (`taskDueDays`) and `reminderTimeline`;
 * the store keeps `maxRemindersPerTask` in step with the switches. `remindAt` and `quietHours` keep their stored values but have no
 * control, because nothing reads them yet (REVIEW §2). Each officer's own extra days are in My preferences. The reminder centre's
 * "Choose how reminders go out" links here with ?reminders=1.
 */
type Draft = { reminderMode: ReminderMode | undefined; timeline: TimelineValues }

const MODE_WARNING: Record<ReminderMode, string> = {
  auto_email: "Platypus will record scheduled reminders automatically, without a draft for approval. This preview does not send email.",
  review_then_auto: "Reminders will wait as drafts until you approve them. This preview records approvals without sending email.",
}

const pl = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`

export default function ReminderSettings() {
  const { state, trySave, getState } = useStore()
  const readOnly = useManagedBy("reminders.edit")
  const s = state.org.settings
  // An old save without a mode keeps none stored (the study export reads that), and reads as "I review, then Platypus sends".
  const saved: Draft = { reminderMode: s.reminderMode === undefined ? undefined : currentReminderMode(s.reminderMode), timeline: timelineFromSettings(s) }
  const { value, set, status } = useSectionSave<Draft>({
    saved,
    save: draft => {
      const now = getState()
      const modePatch = draft.reminderMode !== undefined || now.org.settings.reminderMode !== undefined
        ? { reminderMode: draft.reminderMode ?? null }
        : {}
      const rules: Partial<ClubRules> = { ...timelineRules(draft.timeline), ...modePatch }
      const problem = validateDefaults(mergeRules(now.org.settings, rules), now)
      return problem ? { ok: false, reason: "invalid", message: problem } : trySave({ type: "saveClubRules", rules })
    },
  })
  const [params] = useSearchParams()
  const [pendingMode, setPendingMode] = useState<ReminderMode | null>(null)
  const choice = useRef<HTMLDivElement>(null)
  useEffect(() => { if (params.has("reminders")) choice.current?.scrollIntoView?.({ block: "center" }) }, [])  // once, on arrival

  const mode = currentReminderMode(saved.reminderMode) ?? MISSING_REMINDER_MODE_MEANS
  const proposed = !readOnly && pendingMode !== mode ? pendingMode : null
  const cancel = () => {
    setPendingMode(null)
    choice.current?.querySelector<HTMLInputElement>(`input[value="${mode}"]`)?.focus()
  }
  const confirm = () => {
    if (!proposed) return
    set(x => ({ ...x, reminderMode: proposed }), true)
    setPendingMode(null)
    choice.current?.querySelector<HTMLInputElement>(`input[value="${proposed}"]`)?.focus()
  }
  const v = value.timeline, d = timelineDates(v)
  const setTimelineValue = (next: TimelineValues, now: boolean) => set(x => ({ ...x, timeline: next }), now)
  const changes = timelineChanges(v), on = TIMELINE_KEYS.filter(k => v.on[k]).length
  const to = mode === "auto_email" ? `Email to ${TIMELINE_EXAMPLE.owner}` : `Draft for you, then email to ${TIMELINE_EXAMPLE.owner}`
  const what: Record<TimelineKey, string> = {
    start: to, nudge: "Only if there is no reply", club: `Reminder on the day. ${to}`,
    check: `You check in privately if ${TIMELINE_EXAMPLE.owner} is quiet`, over: to,
  }
  const late = (day: string) => day > TIMELINE_EXAMPLE.asu

  return <SettingsSection title="Reminders" status={status} readOnly={readOnly} testId="reminder-settings">
    <div ref={choice} className="st-group" onKeyDown={event => {
      if (event.key === "Escape" && proposed) { event.preventDefault(); event.stopPropagation(); cancel() }
    }}>
      {/* §7a: two sending choices. The demo never sends anything. Only the chosen option shows its line, for the word budget. */}
      <OptionCards<ReminderMode> legend={REMINDER_MODE_COPY.title} name="reminder-mode" testId="settings-reminder-mode" value={proposed ?? mode}
        options={REMINDER_MODES.map(m => ({ value: m, label: REMINDER_MODE_COPY.options[m].title, hint: mode === m ? REMINDER_MODE_COPY.options[m].body : undefined, testId: `settings-${reminderModeTestId(m)}` }))}
        onChange={m => setPendingMode(m === mode ? null : m)} />
      {proposed && <div role="group" aria-label="Confirm reminder mode" className="form-stack tight" data-testid="reminder-mode-confirm">
        <p className="st-line" role="status">{MODE_WARNING[proposed]}</p>
        <div className="action-row">
          <button type="button" className="btn small btn-primary" onClick={confirm}>Switch</button>
          <button type="button" className="btn small" onClick={cancel}>Cancel</button>
        </div>
      </div>}
      <p className="st-line" data-testid="reminder-plan-settings">At most {PERSON_WEEKLY_EMAIL_LIMIT} reminders per person a week. <Link to="/">Review plan</Link></p>
    </div>
    <SettingsGroup title="One task, start to finish" testId="reminder-timeline-group">
      <div className="rt-head">
        <p className="st-note">Example: {TIMELINE_EXAMPLE.task}, {TIMELINE_EXAMPLE.event}, {TIMELINE_EXAMPLE.owner} ({TIMELINE_EXAMPLE.seat}). ASU deadline {fmtLong(TIMELINE_EXAMPLE.asu)}.</p>
        <p className="rt-reset" data-testid="reminder-timeline-reset-line">
          {changes ? <><span>{pl(changes, "change")} from recommended</span><span aria-hidden="true">·</span>
            <button type="button" className="link" data-testid="reminder-timeline-reset" onClick={() => setTimelineValue(recommendedTimeline(), true)}>Reset to recommended</button></>
            : <span>Recommended settings</span>}
        </p>
      </div>
      <ReminderTimelineEditor value={v} mode={mode} readOnly={!!readOnly} onChange={setTimelineValue} />
      {v.on.check && d.check >= TIMELINE_EXAMPLE.asu && <p className="rt-warn" role="note">Check-in falls on or after the ASU deadline.</p>}
      <div className="rt-rows" role="group" aria-label="Reminder stages">
        {TIMELINE_KEYS.map(k => <div key={k} className={`rt-row${v.on[k] ? "" : " off"}`} data-testid={`reminder-stage-${k}`}>
          <div className="rt-row-text">
            <span className="rt-row-name">{stageLabel(k)}{k === "club" && <small> Event steps only</small>}</span>
            <span className="rt-row-when"><b className={late(d[k]) ? "late" : undefined}>{fmtLong(d[k])}</b> · {v.on[k] ? what[k] : "Off"}</span>
          </div>
          <div className="rt-row-controls">
            <label className="switch rt-switch"><input type="checkbox" checked={v.on[k]} aria-label={stageSwitchLabel(k)} data-testid={`reminder-stage-switch-${k}`}
              onChange={() => setTimelineValue(toggleStage(v, k), true)} /></label>
            <StageNumber k={k} value={v} onChange={n => setTimelineValue(setTimeline(v, k, n), false)} />
            <span className="rt-unit">{stageUnit(k, timelineValue(v, k))}</span>
          </div>
        </div>)}
        <div className={`rt-row${v.on.check ? "" : " off"}`} data-testid="reminder-stage-recovery">
          <div className="rt-row-text">
            <span className="rt-row-name">Recovery plan</span>
            <span className="rt-row-when"><b className={late(d.recovery) ? "late" : undefined}>{fmtLong(d.recovery)}</b> · {v.on.check ? "Suggest a cover and plan the rest" : "Off with Check-in"}</span>
          </div>
          <div className="rt-row-controls"><span className="rt-unit">{pl(RECOVERY_AFTER_OVERDUE_DAYS, "day")} after Overdue. Fixed.</span></div>
        </div>
      </div>
      <p className="st-note" data-testid="reminder-stage-count">{on} of {TIMELINE_KEYS.length} stages on. Each officer's own extra days are in My preferences.</p>
    </SettingsGroup>
  </SettingsSection>
}

/** A stage's number. The text is kept while typing; a value inside the stage's limits goes to the shared state (and the diagram). */
function StageNumber({ k, value, onChange }: { k: TimelineKey; value: TimelineValues; onChange: (n: number) => void }) {
  const n = timelineValue(value, k), [min, max] = timelineLimits(value, k)
  const [text, setText] = useState<string | null>(null)
  return <input type="number" className="st-num rt-num" inputMode="numeric" min={min} max={max} value={text ?? String(n)} aria-label={`${stageLabel(k)}: ${stageUnit(k, n)}`}
    data-testid={`reminder-stage-days-${k}`}
    onChange={e => {
      setText(e.target.value)
      const x = Number(e.target.value)
      if (e.target.value !== "" && Number.isInteger(x) && x >= min && x <= max && x !== n) onChange(x)
    }}
    onBlur={() => setText(null)} />
}
