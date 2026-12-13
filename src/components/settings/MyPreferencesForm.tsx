import type { ProfilePatch } from "../../data/settings"

/**
 * Settings › My preferences, the fields of a person's own profile, one group at a time (Settings overhaul ③B). Plain labelled fields,
 * no numbered steps. Schedule has two settings: how many working days early to be reminded to start, and when the daily reminder
 * email arrives.
 The email time is `remindAt`, the same field onboarding sets.
 * Not edited here, but kept as stored (MySettings saves them unchanged): the preferred channel and busy weeks, removed from this
 * page on 2026-12-05 (DECISIONS.md §9a, §9b); the personal planning margin and the latest-start reminder delay, removed on
 * 2026-12-12; career goal, interests and expectations (dropped in ob-6); and free weekly times, which are set in Team › Meeting time.
 */
export type MyFields = Pick<ProfilePatch, "name" | "email" | "phone" | "asuId" | "daysEarly" | "remindAt">
export const myFields = (p: ProfilePatch): MyFields => ({ name: p.name, email: p.email, phone: p.phone, asuId: p.asuId ?? "", daysEarly: p.daysEarly ?? 0, remindAt: p.remindAt === "evening" ? "evening" : "morning" })
type Props = { value: MyFields; set: (patch: Partial<MyFields>) => void }

export function ProfileFields({ value: p, set }: Props) {
  return <div className="form-grid">
    <label>Fictional name<input value={p.name} maxLength={80} onChange={e => set({ name: e.target.value })} /></label>
    <label>Demo email (example.org)<input type="email" value={p.email} onChange={e => set({ email: e.target.value })} /></label>
    <label>Demo phone (optional)<input placeholder="480-555-0100" value={p.phone} onChange={e => set({ phone: e.target.value })} /></label>
    <label>ASU ID (optional)<input inputMode="numeric" placeholder="9999000001" maxLength={10} value={p.asuId ?? ""} onChange={e => set({ asuId: e.target.value.replace(/\D/g, "") })} /></label>
  </div>
}
