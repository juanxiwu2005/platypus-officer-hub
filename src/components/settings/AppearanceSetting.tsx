import { useState } from "react"
import { APPEARANCES, APPEARANCE_LABELS, applyAppearance, readAppearance, saveAppearance, type Appearance } from "../../lib/appearance"
import { OptionCards } from "./SettingsSection"

/**
 * Settings › My preferences › Appearance: Follow system (default), Always light, Always dark.
 * A choice applies at once and is kept in this browser only (docs/DESIGN_TOKENS.md section 14). The shared option cards, like the
 * other one-of-several choices in Settings.
 */
export function AppearanceSetting() {
  const [value, setValue] = useState<Appearance>(() => readAppearance())
  const [kept, setKept] = useState(true)
  const choose = (next: Appearance) => { setValue(next); applyAppearance(next); setKept(saveAppearance(next)) }
  return <>
    <OptionCards legend="Appearance" name="appearance" value={value} options={APPEARANCES.map(a => ({ value: a, label: APPEARANCE_LABELS[a] }))} onChange={choose} testId="settings-appearance" />
    {!kept && <p role="status" className="save-status err">This browser could not save it; it lasts until you reload.</p>}
  </>
}
