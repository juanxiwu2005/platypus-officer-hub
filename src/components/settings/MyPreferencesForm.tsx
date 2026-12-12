import type { ProfilePatch } from "../../data/settings"

/**
 * Settings › My preferences, the fields of a person's own profile, one group at a time (Settings overhaul ③B). Plain labelled fields,
 * no numbered steps. Schedule separates personal planning margin from reminder timing.
 * Not edited here, but kept as stored (MySettings saves them unchanged): the preferred channel, the reminder time and busy weeks, removed
 * from this page on 2026-12-05 (DECISIONS.md §9a, §9b, §11.19); career goal, interests and expectations (dropped in ob-6); and free
 * weekly times, which are set in Team › Meeting time.
 */
export type MyFields = Pick<ProfilePatch, "name" | "email" | "phone" | "asuId" | "personalBufferEnabled" | "personalBufferDays">
export const myFields = (p: ProfilePatch): MyFields => ({ name: p.name, email: p.email, phone: p.phone, asuId: p.asuId ?? "", personalBufferEnabled: p.personalBufferEnabled, personalBufferDays: p.personalBufferDays })
type Props = { value: MyFields; set: (patch: Partial<MyFields>) => void }
export const SIGN_IN_EMAIL = "Your sign-in email"

/**
 * `signInEmail`: on the server a member's email is their account's (src/server/core.ts withAccountEmail), so it is shown read-only
 * and never saved from here.
 */
export function ProfileFields({ value: p, set, signInEmail }: Props & { signInEmail?: string | null }) {
  return <div className="form-grid">
    <label>Name<input value={p.name} maxLength={80} onChange={e => set({ name: e.target.value })} /></label>
    {signInEmail !== undefined && signInEmail !== null
      ? <label>{SIGN_IN_EMAIL}<input type="email" value={signInEmail} readOnly data-testid="sign-in-email" /></label>
      : <label>Email<input type="email" value={p.email} onChange={e => set({ email: e.target.value })} /></label>}
    <label>Phone (optional)<input type="tel" value={p.phone} onChange={e => set({ phone: e.target.value })} /></label>
    <label>ASU ID (optional)<input inputMode="numeric" maxLength={10} value={p.asuId ?? ""} onChange={e => set({ asuId: e.target.value.replace(/\D/g, "") })} /></label>
  </div>
}

/** The personal planning margin controls. */
export function ExtraDaysFields({ value: p, set }: Props) {
  return <>
    <label className="check-label"><input type="checkbox" checked={p.personalBufferEnabled} onChange={e => set({ personalBufferEnabled: e.target.checked })} />Customize planning margin</label>
    {p.personalBufferEnabled && <label>Planning margin days<input type="number" min="0" max="5" value={p.personalBufferDays} onChange={e => set({ personalBufferDays: Number(e.target.value) })} /></label>}
  </>
}
