import { useState, type ReactNode } from "react"
import { APPEARANCES, APPEARANCE_LABELS, applyAppearance, readAppearance, saveAppearance, type Appearance } from "../../lib/appearance"
import { OptionCards } from "./SettingsSection"

/** Line icons for the three choices (24px grid, stroke = currentColor, like components/icons.tsx); kept here so the entry bundle does not grow. */
const line = (d: string): ReactNode => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
const ICONS: Record<Appearance, ReactNode> = {
  system: line("M3 5h18v11H3zM8 20h8M12 16v4"),
  light: line("M12 8a4 4 0 100 8 4 4 0 000-8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"),
  dark: line("M20 14.5A8 8 0 019.5 4 8 8 0 1020 14.5z"),
}

/**
 * Settings › My preferences › Appearance: Follow system (default), Always light, Always dark.
 * A choice applies at once and is kept in this browser only (docs/DESIGN_TOKENS.md section 14). The shared option cards, like the
 * other one-of-several choices in Settings, each with its icon (monitor, sun, moon).
 */
export function AppearanceSetting() {
  const [value, setValue] = useState<Appearance>(() => readAppearance())
  const [kept, setKept] = useState(true)
  const choose = (next: Appearance) => { setValue(next); applyAppearance(next); setKept(saveAppearance(next)) }
  return <>
    <OptionCards legend="Appearance" name="appearance" value={value} options={APPEARANCES.map(a => ({ value: a, label: APPEARANCE_LABELS[a], icon: ICONS[a] }))} onChange={choose} testId="settings-appearance" />
    {!kept && <p role="status" className="save-status err">This browser could not save it; it lasts until you reload.</p>}
  </>
}
