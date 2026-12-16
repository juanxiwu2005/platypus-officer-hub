import { useState } from "react"
import { APPEARANCES, APPEARANCE_LABELS, applyAppearance, readAppearance, saveAppearance, type Appearance } from "../../lib/appearance"

/** A choice applies at once and is kept in this browser only. */
export function AppearanceSetting() {
  const [value, setValue] = useState<Appearance>(() => readAppearance())
  const [kept, setKept] = useState(true)
  const choose = (next: Appearance) => { setValue(next); applyAppearance(next); setKept(saveAppearance(next)) }
  return <>
    <label className="my-appearance" data-testid="settings-appearance">
      <span>Appearance</span>
      <select value={value} onChange={event => choose(event.target.value as Appearance)}>
        {APPEARANCES.map(appearance => <option key={appearance} value={appearance}>{APPEARANCE_LABELS[appearance]}</option>)}
      </select>
    </label>
    {!kept && <p role="status" className="save-status err">This browser could not save it; it lasts until you reload.</p>}
  </>
}
