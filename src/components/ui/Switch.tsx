import { useId, type ReactNode } from "react"

export function Switch({ label, hint, checked, disabled, onChange, testId }: {
  label: string
  hint?: ReactNode
  checked: boolean
  disabled?: boolean
  onChange: (checked: boolean) => void
  testId?: string
}) {
  const id = useId()
  return <label className="check-label switch">
    <input type="checkbox" role="switch" checked={checked} disabled={disabled}
      aria-labelledby={id} aria-describedby={hint ? `${id}-hint` : undefined}
      onChange={event => onChange(event.target.checked)} data-testid={testId} />
    <span className="switch-copy">
      <span id={id}>{label}</span>
      {hint && <small id={`${id}-hint`}>{hint}</small>}
    </span>
  </label>
}
