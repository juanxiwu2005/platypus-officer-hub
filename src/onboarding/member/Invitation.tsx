import { useId, useState, type ReactNode } from "react"
import { Link, useSearchParams } from "react-router-dom"
import { useStore } from "../../data/store"
import type { Person } from "../../data/types"
import { onboardingCopy } from "../copy"
import { useFlow } from "../engine/useFlow"
import { PRIVACY_PATH } from "../../server/client/consent"
import { fill, inviteProblem } from "./invitation/choice"
import { MemberStrip } from "./invitation/MemberStrip"
import { previewPatch, previewProblem } from "./invitation/profile"
import { StepFooter } from "./invitation/StepFooter"
import { usePreview, type Preview } from "./invitation/usePreview"

const c = onboardingCopy.member.invitation

/**
 * The first screen of officer setup: the club, the seat, the officer's name and email, and their consent to reminder emails
 * (and, in the local preview, to the Privacy Policy). On the server the email is the signed-in account's verified address.
 * The role duties card and the three "what you get" lines were removed on 2026-12-12 (Juanxi): without an uploaded constitution
 * the duties may be wrong. In the local preview the Demo strip can choose an existing officer in this browser's club.
 */
export function Invitation() {
  const [params] = useSearchParams()
  const { state } = useStore()
  const personId = params.get("person")
  if (inviteProblem(state.people, state.org.inviteCode, params.get("invite"), personId)) return <UnavailablePreview />
  return <LocalPreview personId={personId} />
}

function UnavailablePreview() {
  return <section className="ob-card ob-m-card" data-testid="invalid-invite">
    <h1>{onboardingCopy.invalidInvite}</h1>
    <p className="muted">{c.invalidTip}</p>
    <div className="ob-actions">
      <Link className="btn btn-primary" to="/">{c.invalidHome}</Link>
    </div>
  </section>
}

function LocalPreview({ personId }: { personId: string | null }) {
  const preview = usePreview(personId)
  const { person, role } = preview
  if (!person || !role) return <UnavailablePreview />
  return <InvitationForm key={person.id} preview={preview} person={person} />
}

function InvitationForm({ preview, person }: { preview: Preview; person: Person }) {
  const flow = useFlow()
  const { state, role, stored, save, server, accountEmail } = preview
  const [name, setName] = useState(stored?.name ?? person.name)
  // On the server the email is the account's own, already verified at sign-up: shown, never edited here (no unverified address is saved).
  const locked = server ? accountEmail ?? person.email : null
  const [email, setEmail] = useState(locked ?? stored?.email ?? person.email)
  const [emailsAt, setEmailsAt] = useState(stored?.emailsAt)
  const [policyAt, setPolicyAt] = useState(stored?.policyAt)
  const [error, setError] = useState("")
  // A server account agreed to the current Privacy Policy before it could open the club (ServerRoot's policy phase); the preview asks here.
  const needPolicy = !server
  const agreed = Boolean(emailsAt) && (!needPolicy || Boolean(policyAt))
  const edit = (next: { name?: string; email?: string }) => {
    const n = next.name ?? name, e = locked ?? next.email ?? email
    setName(n); setEmail(e); setError("")
    save({ name: n, email: e === person.email ? undefined : e })
  }
  const tick = (key: "emailsAt" | "policyAt", on: boolean) => {
    const at = on ? new Date().toISOString() : undefined
    if (key === "emailsAt") setEmailsAt(at); else setPolicyAt(at)
    setError("")
    save({ [key]: at })
  }
  const invalid = Boolean(error) || undefined, described = error ? "ob-m-you-error" : undefined
  return <form noValidate className="ob-m-page" onSubmit={event => {
    event.preventDefault()
    const e = (locked ?? email).trim()
    const problem = previewProblem(state.people, person, previewPatch(person, stored, { name, email: e }))
    if (problem) { setError(problem); return }
    if (!agreed) { setError(c.mustAgree); return }
    save({ name: name.trim(), email: e === person.email ? undefined : e }); flow?.next()
  }}>
    <section className="ob-card ob-m-card">
      <MemberStrip preview={preview} />
      <h1>{state.org.name}</h1>
      <p className="ob-lead" data-testid="invite-line">{server ? c.joined : c.lead} <b>{role?.displayName}</b></p>
      <div className="ob-m-fields">
        <label className="field">{c.name}<input value={name} maxLength={80} autoComplete="name" aria-invalid={invalid} aria-describedby={described} onChange={e => edit({ name: e.target.value })} /></label>
        {locked !== null
          ? <label className="field">{c.email}<input type="email" value={locked} readOnly aria-describedby={accountEmail ? "ob-m-verified" : undefined} data-testid="account-email" /></label>
          : <label className="field">{c.email}<input type="email" value={email} autoComplete="off" aria-invalid={invalid} aria-describedby={described} onChange={e => edit({ email: e.target.value })} /></label>}
        {locked !== null && accountEmail && <p id="ob-m-verified" className="small muted ob-m-verified" data-testid="email-verified">{c.verified}</p>}
      </div>
      <div className="ob-m-agree" data-testid="consent">
        {needPolicy
          ? <Agree checked={Boolean(policyAt)} invalid={invalid && !policyAt} onChange={on => tick("policyAt", on)} testId="agree-policy">
            {c.agreeBefore}<PolicyLink />{c.agreeAfter}
          </Agree>
          : <p className="small muted" data-testid="policy-agreed">{c.agreedBefore}<PolicyLink />{c.agreedAfter}</p>}
        <Agree checked={Boolean(emailsAt)} invalid={invalid && !emailsAt} onChange={on => tick("emailsAt", on)} testId="agree-emails">
          {(locked ?? email).trim() ? fill(c.emails, { email: (locked ?? email).trim() }) : c.emailsNoAddress}
        </Agree>
      </div>
      {error && <p id="ob-m-you-error" role="alert" className="ob-m-error">{error}</p>}
      {!server && <p className="muted">{c.trust}</p>}
    </section>
    <StepFooter label={c.cta} />
  </form>
}

/** Opens the public Privacy Policy in a new tab, so the form is kept. */
const PolicyLink = () => <a href={PRIVACY_PATH} target="_blank" rel="noopener" data-testid="privacy-link">{c.agreeLink}</a>

/** One consent checkbox: unticked until the officer ticks it. */
function Agree({ checked, invalid, onChange, testId, children }: { checked: boolean; invalid?: boolean; onChange: (on: boolean) => void; testId: string; children: ReactNode }) {
  const id = useId()
  return <div className="ob-m-agree-row">
    <input id={id} type="checkbox" checked={checked} aria-invalid={invalid || undefined} aria-describedby={invalid ? "ob-m-you-error" : undefined} onChange={e => onChange(e.target.checked)} data-testid={testId} />
    <label htmlFor={id}>{children}</label>
  </div>
}
