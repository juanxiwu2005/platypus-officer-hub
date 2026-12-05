import type { CSSProperties } from "react"
import { useStore, useViewer } from "../../data/store"
import { can, changesFromRecommended, isOfficer } from "../../data/capabilities"
import { effectiveReminderMode } from "../../data/settingsDefaults"
import { REMINDER_MODE_COPY } from "../../data/reminderMode"
import type { DemoState, Person } from "../../data/types"
import { publishedWorkflowTemplates } from "../../data/workflowTemplates"
import { calendarProvider } from "../../lib/calendarLink"
import { SettingsSection } from "./SettingsSection"
import { useSettingsNav, type SettingsTab } from "./settingsNav"

/** One card of the setup path: the tab it opens, where it stands in a few words, and whether it is done. */
export interface SetupStep { id: SettingsTab; title: string; meta: string; done: boolean; pill: string; personal?: boolean }

/**
 * The setup path (DECISIONS.md §2): the club-wide areas in order, then My preferences, set apart as "Just you" (§2c). Each step's state
 * comes from the club's own data, so nothing extra is stored. My preferences is done once the viewer's calendar is connected.
 * Event workflows is listed only for those who see its tab; My preferences only for a current officer, who can connect a calendar.
 */
export function setupSteps(s: DemoState, me: Person | undefined, showWorkflow: boolean): SetupStep[] {
  const steps: SetupStep[] = []
  const profileDone = !!s.org.name.trim() && !!s.org.mission.trim()
  steps.push({ id: "club", title: "Club profile", meta: "Name, school and mission", done: profileDone, pill: profileDone ? "Done" : "To do" })

  const open = s.roles.filter(r => !r.holderId)
  const filled = s.roles.length - open.length
  steps.push({
    id: "people", title: "People & teams", done: !open.length, pill: open.length ? "In progress" : "Done",
    meta: `${filled} of ${s.roles.length} seats filled${open.length === 1 ? ` · ${open[0].displayName} open` : open.length ? ` · ${open.length} open` : ""}`,
  })

  // The recommended permissions are a finished setup; changes from it are the president's choice, not something left to do.
  const changes = changesFromRecommended(s)
  steps.push({ id: "permissions", title: "Permissions", done: true, pill: changes ? "Changed" : "Recommended", meta: changes ? `${changes} ${changes === 1 ? "change" : "changes"} from recommended` : "Using the recommended setup" })

  if (showWorkflow) {
    const workflows = publishedWorkflowTemplates(s)
    const main = workflows.find(w => w.id === s.org.defaultWorkflowTemplateId) ?? workflows[0]
    steps.push({ id: "workflow", title: "Event workflows", done: !!main, pill: main ? "Ready" : "To do", meta: main ? `${main.name} · version ${main.version}` : "No saved workflow yet" })
  }

  const chosen = s.org.settings.reminderMode !== undefined
  steps.push({ id: "reminders", title: "Reminders", done: chosen, pill: chosen ? "On" : "To do", meta: chosen ? REMINDER_MODE_COPY.options[effectiveReminderMode(s.org.settings)].title : "Choose how reminders go out" })

  if (me && isOfficer(me)) {
    const provider = calendarProvider(me.calendarLink ?? "")
    steps.push({ id: "me", title: "My preferences", personal: true, done: !!provider, pill: provider ? "Calendar connected" : "Calendar not connected", meta: "Calendar sync, extra days and appearance" })
  }
  return steps
}

const Check = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12l5 5 9-10" /></svg>

/**
 * Settings › Start here (DECISIONS.md §2), where Settings opens: progress at the top, then the setup path, each card opening its tab.
 * The next step left to do has the primary button. No "Where did it go?" table, no "Also here" card (§2b, §2d).
 */
export default function StartHere() {
  const { state } = useStore()
  const { person } = useViewer()
  const go = useSettingsNav()
  const steps = setupSteps(state, person, can(state, "workflow.edit"))
  const done = steps.filter(s => s.done).length
  const next = steps.find(s => !s.done)
  return <SettingsSection title="Start here" intro="Set these up in order. Each step changes what officers see." testId="start-here">
    <div className="sh-progress">
      <p className="st-line" id="sh-progress-label"><b>{done === steps.length ? `All ${done} done` : `${done} of ${steps.length} done`}</b>{next && ` · Next: ${next.title}`}</p>
      <div className="sh-bar" role="progressbar" aria-labelledby="sh-progress-label" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={done}>
        <i style={{ "--sh-done": steps.length ? done / steps.length : 0 } as CSSProperties} />
      </div>
    </div>
    <ol className="sh-path">
      {steps.map((s, i) => <li key={s.id} className={`sh-step${s.done ? " done" : ""}${s.personal ? " personal" : ""}`} data-testid={`start-${s.id}`} data-done={s.done ? "true" : "false"}>
        <span className="sh-num" aria-hidden="true">{s.done ? <Check /> : i + 1}</span>
        <div className="sh-card">
          <div className="sh-top">
            <h3 className="st-subhead">{s.title}</h3>
            {s.personal && <span className="sh-scope">Just you</span>}
            <span className={`st-state ${s.done ? "ok" : "warn"}`}>{s.pill}</span>
          </div>
          <div className="sh-foot">
            <p className="st-line">{s.meta}</p>
            <button type="button" className={`btn${s === next ? " btn-primary" : ""}`} aria-label={`Open ${s.title}`} onClick={() => go(s.id)}>Open</button>
          </div>
        </div>
      </li>)}
    </ol>
  </SettingsSection>
}
