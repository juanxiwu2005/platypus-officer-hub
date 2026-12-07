import { useId, type ReactNode } from "react"
import type { SaveState } from "./useSectionSave"
import "../../styles/st-01-settings.css"

/*
 * The Settings section contract (Settings overhaul ⑤B, docs/feedback-fix/SETTINGS_OVERHAUL_PLAN.md, "Section contract").
 * Every tab renders one SettingsSection: one card, one heading named like the nav item, the section's actions and its one save line
 * on the right, an optional one-line intro, and the same read-only line everywhere. Sub-groups inside are `SettingsGroup`s
 * (a subheading, not another card). The props below are the contract other files build on; styles are in st-01-settings.css.
 */
export function SaveLine({ status, testId }: { status: SaveState; testId?: string }) {
  if (status.kind === "idle") return null
  if (status.kind === "pending") return <p role="status" className="save-line" data-testid={testId}>Saving…</p>
  if (status.kind === "recovered") return <p role="status" className="save-line" data-testid={testId}>Unsaved changes recovered.
    <button type="button" className="link" onClick={status.save}>Save</button><button type="button" className="link" onClick={status.discard}>Discard</button>
  </p>
  if (status.kind === "saved") return <p role="status" className="save-line ok" data-testid={testId}>Saved<span aria-hidden="true">·</span><button type="button" className="link" onClick={status.undo}>Undo</button></p>
  if (status.kind === "refused") return <p role="status" className="save-line err" data-testid={testId}>{status.message}</p>
  return <p role="status" className="save-line err" data-testid={testId}>{status.message}<button type="button" className="link" onClick={status.retry}>Retry</button></p>
}

export function SettingsSection({ title, intro, actions, status, readOnly, keepBodyInteractive = false, children, openGroups, testId }: {
  title: string
  /** At most one short line. Longer explanations belong in an Info bubble beside the field. */
  intro?: ReactNode
  actions?: ReactNode
  status?: SaveState
  /** Why this viewer cannot change the section (e.g. from `ManagedBy`); null or absent when they can. */
  readOnly?: ReactNode
  /** Interactive groups that hide their own edit controls remain available in read-only view. */
  keepBodyInteractive?: boolean
  children: ReactNode
  /**
   * Sub-groups after the body that `readOnly` never disables, because someone who cannot change the section may still act there
   * (Playbook: the VP reviews reported answers although only the president changes Playbook settings).
   */
  openGroups?: ReactNode
  testId?: string
}) {
  return <section className="card st-section" data-testid={testId} aria-label={title}>
    <header className="st-head">
      <h2>{title}</h2>
      {(actions || status) && <div className="st-head-side">{actions}{status && <SaveLine status={status} />}</div>}
    </header>
    {intro && <p className="st-intro">{intro}</p>}
    {readOnly && <p className="st-readonly" data-testid="settings-read-only">{readOnly}</p>}
    <fieldset className="st-body" disabled={!!readOnly && !keepBodyInteractive}>{children}</fieldset>
    {openGroups}
  </section>
}

/** A sub-group of a section: a subheading and its fields, optionally with one Info bubble beside the heading. */
export function SettingsGroup({ title, info, children, className, testId }: { title?: ReactNode; info?: ReactNode; children: ReactNode; className?: string; testId?: string }) {
  return <div className={`st-group${className ? ` ${className}` : ""}`} data-testid={testId}>
    {title && <h3 className="st-subhead">{title}{info}</h3>}
    {children}
  </div>
}

/** Pick one, as option cards with an optional one-line hint each (reminder mode, event creators, appearance, Playbook managers). */
export function OptionCards<V extends string>({ legend, name, value, options, onChange, disabled, testId }: {
  /** The question. A string, or a string with one Info bubble after it. */
  legend: ReactNode
  name: string
  value: V | undefined
  /** `icon`: an optional decorative glyph before the label (Appearance). */
  options: readonly { value: V; label: string; hint?: string; icon?: ReactNode; testId?: string }[]
  onChange: (value: V) => void
  disabled?: boolean
  testId?: string
}) {
  const id = useId()
  return <fieldset className="st-options" disabled={disabled} data-testid={testId}>
    <legend>{legend}</legend>
    {options.map(o => {
      // The hint describes the choice but is not part of its name, so the radio is announced (and logged) by its label alone.
      const hintId = o.hint ? `${id}-${o.value}` : undefined
      return <label key={o.value} className="st-option">
        <input type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} data-testid={o.testId} aria-describedby={hintId} />
        {o.icon && <span className="st-option-icon" aria-hidden="true">{o.icon}</span>}
        <span>{o.label}{o.hint && <small id={hintId} aria-hidden="true">{o.hint}</small>}</span>
      </label>
    })}
  </fieldset>
}
