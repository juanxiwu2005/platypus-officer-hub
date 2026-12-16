import { useState } from "react"
import { Link, useSearchParams } from "react-router-dom"
import { useStore } from "../../data/store"
import { useServerSession } from "../../server/session"
import { dutiesOf } from "../../data/structure"
import type { Person } from "../../data/types"
import { onboardingCopy } from "../copy"
import { useFlow } from "../engine/useFlow"
import { fill, inviteProblem } from "./invitation/choice"
import { MemberStrip } from "./invitation/MemberStrip"
import { previewPatch, previewProblem } from "./invitation/profile"
import { StepFooter } from "./invitation/StepFooter"
import { usePreview, type Preview } from "./invitation/usePreview"

const c = onboardingCopy.member.invitation

/**
 * The first screen of the local officer setup preview, including existing /join links.
 * The Demo strip can choose an existing officer in this browser's club.
 */
export function Invitation() {
  const [params] = useSearchParams()
  const { state } = useStore()
  const server = useServerSession()
  const personId = server ? null : params.get("person")
  if (!server && inviteProblem(state.people, state.org.inviteCode, params.get("invite"), personId)) return <UnavailablePreview />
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
  const { state, role, boss, stored, save } = preview
  const [name, setName] = useState(stored?.name ?? person.name)
  const [email, setEmail] = useState(stored?.email ?? person.email)
  const [error, setError] = useState("")
  const edit = (next: { name?: string; email?: string }) => {
    const n = next.name ?? name, e = next.email ?? email
    setName(n); setEmail(e); setError("")
    save({ name: n, email: e === person.email ? undefined : e })
  }
  return <form noValidate className="ob-m-page" onSubmit={event => {
    event.preventDefault()
    const duplicate = state.people.some(item => item.id !== person.id && item.name.trim().toLowerCase() === name.trim().toLowerCase())
    const problem = preview.server
      ? !person.accountEmail ? "Verify your sign-in email before continuing." : !name.trim() ? "Enter your name." : duplicate ? "Choose a name that identifies you in this club." : null
      : previewProblem(state.people, person, previewPatch(person, stored, { name, email }))
    if (problem) { setError(problem); return }
    save({ name: name.trim(), email: email.trim() === person.email ? undefined : email.trim() }); flow?.next()
  }}>
    <section className="ob-card ob-m-card">
      <MemberStrip preview={preview} />
      <h1>{state.org.name}</h1>
      <p className="ob-lead" data-testid="invite-line">{preview.server ? c.joined : c.lead} <b>{role?.displayName}</b></p>
      {role && <section className="ob-m-role" aria-label="Your role" data-testid="role-card">
        <p className="ob-m-role-name">{role.displayName}</p>
        {boss && <p className="muted">{fill(c.boss, { boss: boss.displayName })}</p>}
        {!preview.server && <p className="ob-m-duties">{dutiesOf(role)}</p>}
      </section>}
      {!preview.server && <ul className="ob-m-gets">{c.gets.map(line => <li key={line}>{line}</li>)}</ul>}
      <div className="ob-m-fields">
        <label className="field">{c.name}<input value={name} maxLength={80} autoComplete="off" aria-invalid={Boolean(error) || undefined} aria-describedby={error ? "ob-m-you-error" : undefined} onChange={e => edit({ name: e.target.value })} /></label>
        {preview.server
          ? <label className="field">Verified sign-in email<input type="email" value={person.accountEmail ?? ""} readOnly /></label>
          : <label className="field">{c.email}<input type="email" value={email} autoComplete="off" aria-invalid={Boolean(error) || undefined} aria-describedby={error ? "ob-m-you-error" : undefined} onChange={e => edit({ email: e.target.value })} /></label>}
      </div>
      {error && <p id="ob-m-you-error" role="alert" className="ob-m-error">{error}</p>}
      <p className="muted">{preview.server ? "Members of this club can see your sign-in email in People & teams." : c.trust}</p>
    </section>
    <StepFooter label={c.cta} />
  </form>
}
