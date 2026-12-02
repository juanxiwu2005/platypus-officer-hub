import type { ReactNode } from "react"
import type { SaveState } from "./useSectionSave"

/*
 * The Settings section contract (Settings overhaul ⑤B, docs/feedback-fix/SETTINGS_OVERHAUL_PLAN.md, "Section contract").
 * Every tab renders one SettingsSection: one card, one heading named like the nav item, the section's actions and its one save line
 * on the right, an optional one-line intro, and the same read-only line everywhere. The wave 2 shell agent owns the styling; the props
 * below are the contract other files build on.
 */
export function SaveLine({ status }: { status: SaveState }) {
  if (status.kind === "idle") return null
  if (status.kind === "pending") return <p role="status" className="save-line">Saving…</p>
  if (status.kind === "saved") return <p role="status" className="save-line ok">Saved<button type="button" className="link" onClick={status.undo}>Undo</button></p>
  if (status.kind === "refused") return <p role="status" className="save-line err">{status.message}</p>
  return <p role="status" className="save-line err">{status.message}<button type="button" className="link" onClick={status.retry}>Retry</button></p>
}

export function SettingsSection({ title, intro, actions, status, readOnly, children, testId }: {
  title: string
  /** At most one short line. Longer explanations belong in an Info bubble beside the field. */
  intro?: ReactNode
  actions?: ReactNode
  status?: SaveState
  /** Why this viewer cannot change the section (e.g. from `ManagedBy`); null or absent when they can. */
  readOnly?: ReactNode
  children: ReactNode
  testId?: string
}) {
  return <section className="card st-section" data-testid={testId} aria-label={title}>
    <header className="st-head">
      <h2>{title}</h2>
      <div className="st-head-side">{actions}{status && <SaveLine status={status} />}</div>
    </header>
    {intro && <p className="small muted st-intro">{intro}</p>}
    {readOnly && <p className="st-readonly" data-testid="settings-read-only">{readOnly}</p>}
    <fieldset className="st-body" disabled={!!readOnly}>{children}</fieldset>
  </section>
}

/** Pick one, as option cards with an optional one-line hint each (reminder mode, event creators, appearance, Playbook managers). */
export function OptionCards<V extends string>({ legend, name, value, options, onChange, disabled, testId }: {
  legend: string
  name: string
  value: V | undefined
  options: readonly { value: V; label: string; hint?: string; testId?: string }[]
  onChange: (value: V) => void
  disabled?: boolean
  testId?: string
}) {
  return <fieldset className="st-options" disabled={disabled} data-testid={testId}>
    <legend>{legend}</legend>
    {options.map(o => <label key={o.value} className="st-option">
      <input type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} data-testid={o.testId} />
      <span>{o.label}{o.hint && <small>{o.hint}</small>}</span>
    </label>)}
  </fieldset>
}
