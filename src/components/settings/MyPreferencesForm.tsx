import { useState } from "react"
import type { Channel } from "../../data/types"
import { withPreferredChannel, type ProfilePatch } from "../../data/settings"
import { mondayOf } from "../../engine/team"
import { fmtShort } from "../../lib/dates"

/**
 * Settings › My preferences, the fields of a person's own profile, one group at a time (Settings overhaul ③B). Plain labelled fields,
 * no numbered steps. Career goal, interests, expectations and free weekly times are not edited here: the first three were dropped from
 * member setup (ob-6), free times are set in Team › Meeting time. One name per thing: the personal buffer is "extra days" in every
 * visible label (the club buffer is "days early").
 */
export type MyFields = Pick<ProfilePatch, "name" | "email" | "phone" | "asuId" | "channels" | "remindAt" | "busyWeeks" | "personalBufferEnabled" | "personalBufferDays">
export const myFields = (p: ProfilePatch): MyFields => ({ name: p.name, email: p.email, phone: p.phone, asuId: p.asuId ?? "", channels: p.channels, remindAt: p.remindAt, busyWeeks: p.busyWeeks, personalBufferEnabled: p.personalBufferEnabled, personalBufferDays: p.personalBufferDays })
type Props = { value: MyFields; set: (patch: Partial<MyFields>) => void }

export function ProfileFields({ value: p, set }: Props) {
  return <div className="form-grid">
    <label>Fictional name<input value={p.name} maxLength={80} onChange={e => set({ name: e.target.value })} /></label>
    <label>Demo email (example.org)<input type="email" value={p.email} onChange={e => set({ email: e.target.value })} /></label>
    <label>Demo phone (optional)<input placeholder="480-555-0100" value={p.phone} onChange={e => set({ phone: e.target.value })} /></label>
    <label>ASU ID (optional)<input inputMode="numeric" placeholder="9999000001" maxLength={10} value={p.asuId ?? ""} onChange={e => set({ asuId: e.target.value.replace(/\D/g, "") })} /></label>
  </div>
}

/** Choosing a channel puts it first and keeps the others (Person.channels keeps every channel). */
export function NotificationFields({ value: p, set }: Props) {
  return <div className="form-grid">
    <label>Preferred channel<select value={p.channels[0]} onChange={e => set({ channels: withPreferredChannel(p.channels, e.target.value as Channel) })}><option value="whatsapp">WhatsApp</option><option value="sms">SMS</option><option value="email">Gmail / email</option></select></label>
    <label>Reminder time<select value={p.remindAt} onChange={e => set({ remindAt: e.target.value as ProfilePatch["remindAt"] })}><option value="morning">Morning</option><option value="evening">Evening</option></select></label>
  </div>
}

/** Weeks the planner avoids for this person, by their Monday; shown as "Week of Nov 9". */
export function BusyWeeks({ value: p, set }: Props) {
  const [busyDate, setBusyDate] = useState("")
  return <div className="form-stack" data-testid="busy-weeks">
    <div className="action-row"><label>A date in your busy week<input type="date" value={busyDate} onChange={e => setBusyDate(e.target.value)} /></label><button type="button" className="btn" disabled={!busyDate || p.busyWeeks.length >= 20} onClick={() => { set({ busyWeeks: [...new Set([...p.busyWeeks, mondayOf(busyDate)])].sort() }); setBusyDate("") }}>Add busy week</button></div>
    {p.busyWeeks.length > 0 && <ul className="my-weeks">{p.busyWeeks.map(w => <li key={w}><span>Week of {fmtShort(w)}</span><button type="button" className="btn small" aria-label={`Remove week of ${fmtShort(w)}`} onClick={() => set({ busyWeeks: p.busyWeeks.filter(x => x !== w) })}>Remove</button></li>)}</ul>}
  </div>
}

/** The personal buffer's own settings; the computed number and the handoff choice sit beside it in My preferences. */
export function ExtraDaysFields({ value: p, set }: Props) {
  return <>
    <label className="check-label"><input type="checkbox" checked={p.personalBufferEnabled} onChange={e => set({ personalBufferEnabled: e.target.checked })} />Customize my extra days</label>
    {p.personalBufferEnabled && <label>My extra days<input type="number" min="0" max="5" value={p.personalBufferDays} onChange={e => set({ personalBufferDays: Number(e.target.value) })} /></label>}
  </>
}

/** Every field above in one form (the shape older callers use). */
export function MyPreferencesForm({ value, onChange }: { value: ProfilePatch; onChange: (p: ProfilePatch) => void }) {
  const props: Props = { value: myFields(value), set: patch => onChange({ ...value, ...patch }) }
  return <div className="form-stack" data-testid="my-preferences-form"><ProfileFields {...props} /><NotificationFields {...props} /><BusyWeeks {...props} /><ExtraDaysFields {...props} /></div>
}
