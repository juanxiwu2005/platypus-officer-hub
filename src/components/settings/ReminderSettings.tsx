import { useEffect, useRef } from "react"
import { Link, useSearchParams } from "react-router-dom"
import { useStore } from "../../data/store"
import { mergeRules, validateDefaults, type ClubRules } from "../../data/settings"
import { CLUB_BUFFER_RANGE, DEFAULT_TASK_DUE_DAYS, FOLLOWUP_DAY_RANGE, PERSON_WEEKLY_EMAIL_LIMIT, REMINDER_CAP_RANGE, TASK_DUE_CHOICES } from "../../data/settingsDefaults"
import { REMINDER_MODE_COPY, REMINDER_MODES, reminderModeTestId } from "../../data/reminderMode"
import type { OrgSettings, ReminderMode } from "../../data/types"
import { Info } from "../ui"
import { useManagedBy } from "./ManagedBy"
import { OptionCards, SettingsGroup, SettingsSection } from "./SettingsSection"
import { useSectionSave } from "./useSectionSave"

/*
 * Settings › Reminders & deadlines (Settings overhaul ⑥B): how reminders go out, the weekly cap, days early, task length, the
 * reminder limit per task and the three follow-up days, saved as club rules (`saveClubRules`). A choice saves at once; a number
 * saves 500 ms after the last change. The reminder centre's "Choose how reminders go out" links here with ?reminders=1.
 * Who can create events moved to Permissions.
 */
type Rules = Pick<ClubRules, "reminderMode" | "clubBufferBusinessDays" | "taskDueDays" | "maxRemindersPerTask"> & { silenceProtocol: Pick<OrgSettings["silenceProtocol"], "presidentDay" | "reassignDay" | "retroDay"> }
const FOLLOW_UPS = [["presidentDay", "Private check day"], ["reassignDay", "Temporary owner day"], ["retroDay", "Recovery day"]] as const
const num = (raw: string) => raw === "" ? Number.NaN : Number(raw)
const shown = (n: number | undefined) => typeof n === "number" && Number.isFinite(n) ? n : ""

export default function ReminderSettings() {
  const { state, trySave, getState } = useStore()
  const readOnly = useManagedBy("reminders.edit")
  const s = state.org.settings, p = s.silenceProtocol
  const saved: Rules = { reminderMode: s.reminderMode, clubBufferBusinessDays: s.clubBufferBusinessDays, taskDueDays: s.taskDueDays, maxRemindersPerTask: s.maxRemindersPerTask, silenceProtocol: { presidentDay: p.presidentDay, reassignDay: p.reassignDay, retroDay: p.retroDay } }
  const { value, set, status } = useSectionSave<Rules>({
    saved,
    save: rules => {
      const now = getState(), problem = validateDefaults(mergeRules(now.org.settings, rules), now)
      return problem ? { ok: false, reason: "invalid", message: problem } : trySave({ type: "saveClubRules", rules })
    },
  })
  const [params] = useSearchParams()
  const choice = useRef<HTMLDivElement>(null)
  useEffect(() => { if (params.has("reminders")) choice.current?.scrollIntoView?.({ block: "center" }) }, [])  // once, on arrival
  const followUp = (key: (typeof FOLLOW_UPS)[number][0], raw: string) => set(v => ({ ...v, silenceProtocol: { ...v.silenceProtocol, [key]: num(raw) } }))

  return <SettingsSection title="Reminders & deadlines" status={status} readOnly={readOnly} testId="reminder-settings">
    <div ref={choice} className="st-group">
      {/* FB-8: the three sending choices. The demo never sends anything. An old save without a choice shows none ticked. Only the
          chosen option shows its line, to stay inside the page's word budget. */}
      <OptionCards<ReminderMode> legend={REMINDER_MODE_COPY.title} name="reminder-mode" testId="settings-reminder-mode" value={value.reminderMode}
        options={REMINDER_MODES.map(m => ({ value: m, label: REMINDER_MODE_COPY.options[m].title, hint: value.reminderMode === m ? REMINDER_MODE_COPY.options[m].body : undefined, testId: `settings-${reminderModeTestId(m)}` }))}
        onChange={m => set(v => ({ ...v, reminderMode: m }), true)} />
      <p className="st-line" data-testid="reminder-plan-settings">At most {PERSON_WEEKLY_EMAIL_LIMIT} reminders per person a week. <Link to="/">Review plan</Link></p>
    </div>
    <SettingsGroup title="Deadlines">
      <div className="st-fields">
        <label className="st-field">Days early before ASU deadlines<input type="number" className="st-num" min={CLUB_BUFFER_RANGE.min} max={CLUB_BUFFER_RANGE.max} value={shown(value.clubBufferBusinessDays)} onChange={e => set(v => ({ ...v, clubBufferBusinessDays: num(e.target.value) }))} /></label>
        <label className="st-field">Task length<select className="st-num" aria-label="Usual task length" value={value.taskDueDays ?? DEFAULT_TASK_DUE_DAYS} onChange={e => set(v => ({ ...v, taskDueDays: Number(e.target.value) }), true)}>{TASK_DUE_CHOICES.map(d => <option key={d} value={d}>{d} days</option>)}</select></label>
      </div>
    </SettingsGroup>
    <SettingsGroup title="Follow-ups" info={<Info label="About follow-up days">Days after a task goes quiet (no update). Private check: the president checks in with the owner. Temporary owner: Platypus suggests someone to cover it. Recovery: a revised timeline and a review task. Each day comes after the one before.</Info>}>
      <div className="st-fields">
        <label className="st-field">Reminder limit per task<input type="number" className="st-num" min={REMINDER_CAP_RANGE.min} max={REMINDER_CAP_RANGE.max} value={shown(value.maxRemindersPerTask)} onChange={e => set(v => ({ ...v, maxRemindersPerTask: num(e.target.value) }))} /></label>
        {FOLLOW_UPS.map(([key, label]) => <label key={key} className="st-field">{label}<input type="number" className="st-num" min={FOLLOWUP_DAY_RANGE.min} max={FOLLOWUP_DAY_RANGE.max} value={shown(value.silenceProtocol[key])} onChange={e => followUp(key, e.target.value)} /></label>)}
      </div>
    </SettingsGroup>
  </SettingsSection>
}
