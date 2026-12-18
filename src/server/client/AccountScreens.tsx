import { useEffect, useId, useRef, useState, type FormEvent, type InputHTMLAttributes, type ReactNode } from "react"
import { Logo } from "../../components/icons"
import type { SeatsResponse } from "../contract"
import type { Auth } from "./auth"
import { DEMO_PATH, PRICING_PATH, PRIVACY_PATH, policyAcceptance } from "./consent"
import { fill, serverCopy as c } from "./copy"
import { parseInvite, passwordProblems, validEmail, type Invite } from "./forms"

/**
 * The server-mode account screens (server migration step 1): one calm, centred panel with the product mark, one title, large
 * fields, one primary button and quiet secondary links. Every screen of this file uses AuthLayout.
 */

export function AuthLayout({ title, children, below, wide = false, demo = false }: { title: string; children?: ReactNode; below?: ReactNode; wide?: boolean; demo?: boolean }) {
  const heading = useRef<HTMLHeadingElement>(null)
  const panel = useRef<HTMLElement>(null)
  // A new screen without an autofocused field moves focus to its title, so keyboard and screen-reader users start at the top.
  useEffect(() => {
    if (!panel.current?.contains(document.activeElement)) heading.current?.focus({ preventScroll: true })
  }, [title])
  const main = <main id="main" ref={panel} className={`server-panel ctl-lg${wide ? " server-panel-wide" : ""}`} aria-labelledby="server-title">
    <div className="server-mark"><Logo /><span>{c.brand}</span></div>
    <h1 id="server-title" className="server-title" ref={heading} tabIndex={-1}>{title}</h1>
    {children}
  </main>
  // With the demo card, laptop-width screens place it beside the panel, at the top, so it shows without scrolling and never
  // covers the form (Juanxi 2026-12-18: on sign-up it sat below the fold). Narrow screens keep it under the panel.
  return <div className={`server-auth${demo ? " server-auth-demo" : ""}`}>
    {demo ? <div className="server-pair">{main}<DemoInvite /></div> : main}
    {below && <div className="server-below">{below}</div>}
    <footer className="server-footer">{c.footer} · <PolicyLink testId="privacy-footer">{c.privacy}</PolicyLink> · <a href={PRICING_PATH} className="server-policy-link" data-testid="pricing-footer">{c.pricing}</a></footer>
  </div>
}

/**
 * Sign-in, sign-up and Get started: one large card that opens the fictional demo club (Juanxi 2026-12-18: "a prominent Demo button,
 * one click to the demo"). It opens in a new tab so a half-filled form is kept.
 */
const DemoInvite = () => <a href={DEMO_PATH} target="_blank" rel="noopener" className="server-demo" data-testid="try-demo-link">
  <svg className="server-demo-icon" viewBox="0 0 24 24" width="28" height="28" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" strokeWidth="1.8" /><path d="M10 8.5v7l5.5-3.5z" fill="currentColor" /></svg>
  <span className="server-demo-text" data-testid="try-demo">
    <strong>{c.demo.title}</strong>
    <span className="server-hint">{c.demo.note}</span>
  </span>
  <span className="btn btn-primary server-demo-go" aria-hidden="true">{c.demo.action}</span>
  <span className="sr-only">{c.demo.newTab}</span>
</a>

function Field({ label, error, hint, ...input }: { label: string; error?: string | null; hint?: string } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId()
  const note = error ? `${id}-err` : hint ? `${id}-hint` : undefined
  return <div className="server-field">
    <label htmlFor={id}>{label}</label>
    <input id={id} aria-invalid={error ? true : undefined} aria-describedby={note} {...input} />
    {error ? <p id={note} className="server-field-err">{error}</p> : hint ? <p id={note} className="server-hint">{hint}</p> : null}
  </div>
}

/** Opens the public Privacy Policy in a new tab, so a half-filled form is kept. */
const PolicyLink = ({ children, testId }: { children: ReactNode; testId?: string }) =>
  <a href={PRIVACY_PATH} target="_blank" rel="noopener" className="server-policy-link" data-testid={testId}>{children}</a>

/** The consent box (sign-up and policy update): unticked by default, links the policy, and names its Section 7 terms. */
function AgreeBox({ checked, error, onChange }: { checked: boolean; error: string | null; onChange: (checked: boolean) => void }) {
  const id = useId()
  return <div className="server-agree">
    <input id={id} type="checkbox" checked={checked} required aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-err` : undefined}
      onChange={e => onChange(e.target.checked)} data-testid="agree-privacy" />
    <label htmlFor={id}>{c.signUp.agreeBefore}<PolicyLink testId="privacy-signup">{c.signUp.agreeLink}</PolicyLink>{c.signUp.agreeAfter}</label>
    {error && <p id={`${id}-err`} className="server-field-err">{error}</p>}
  </div>
}

const Problem = ({ text }: { text: string | null }) => text ? <p role="alert" className="server-problem">{text}</p> : null
const Quiet = ({ children, onClick, testId }: { children: ReactNode; onClick: () => void; testId?: string }) =>
  <button type="button" className="server-link" onClick={onClick} data-testid={testId}>{children}</button>
const Submit = ({ busy, label, busyLabel, disabled = false }: { busy: boolean; label: string; busyLabel?: string; disabled?: boolean }) =>
  <button type="submit" className="btn btn-primary server-submit" disabled={busy || disabled} aria-busy={busy || undefined}>{busy && busyLabel ? busyLabel : label}</button>

export type AccountView = "signin" | "signup" | "confirm" | "forgot" | "forgot-sent" | "link"

/**
 * Signed out: sign in with a password (the default), create an account, confirm it by email, reset a forgotten password, or
 * the older emailed sign-in link and code. `context` names the club and seat a person picked from an invite link.
 */
export function AccountFlow({ auth, error, initial = "signin", context, onSignedIn }: { auth: Auth; error: string | null; initial?: AccountView; context?: ReactNode; onSignedIn: () => void }) {
  const [view, setView] = useState<AccountView>(initial)
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [confirm, setConfirm] = useState("")
  const [code, setCode] = useState("")
  const [codeSent, setCodeSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const submitting = useRef(false)
  const [problem, setProblem] = useState<string | null>(error)
  const [note, setNote] = useState<string | null>(null)
  const [unconfirmed, setUnconfirmed] = useState(false)
  const [agreed, setAgreed] = useState(false)
  const [agreeError, setAgreeError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string; confirm?: string }>({})
  const go = (next: AccountView) => { setView(next); setProblem(null); setNote(null); setUnconfirmed(false); setFieldErrors({}); setPassword(""); setConfirm(""); setCodeSent(false); setCode(""); setAgreed(false); setAgreeError(null) }
  const address = email.trim()
  const run = async (work: () => Promise<void>) => {
    if (submitting.current) return
    submitting.current = true
    setBusy(true); setProblem(null); setNote(null)
    try { await work() }
    catch { setProblem(c.problems.failed) }
    finally { submitting.current = false; setBusy(false) }
  }
  const emailOk = () => { if (validEmail(address)) return true; setFieldErrors({ email: c.problems.badEmail }); return false }

  const signIn = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    // Password managers can fill the DOM without firing React change events before submitting.
    const loginEmail = String(form.get("email") ?? "").trim()
    const loginPassword = String(form.get("password") ?? "")
    const errors = { email: validEmail(loginEmail) ? undefined : c.problems.badEmail, password: loginPassword ? undefined : c.problems.noPassword }
    setEmail(loginEmail)
    setFieldErrors(errors)
    if (errors.email || errors.password) return
    void run(async () => {
      const r = await auth.signIn(loginEmail, loginPassword)
      if (r.ok) { onSignedIn(); return }
      setUnconfirmed(Boolean(r.unconfirmed))
      setProblem(r.problem)
    })
  }
  const signUp = (e: FormEvent) => {
    e.preventDefault()
    const errors = { email: validEmail(address) ? undefined : c.problems.badEmail, ...passwordProblems(password, confirm) }
    setFieldErrors(errors)
    setAgreeError(agreed ? null : c.signUp.mustAgree)
    if (errors.email || errors.password || errors.confirm || !agreed) return
    void run(async () => {
      const r = await auth.signUp(address, password, policyAcceptance())
      if (!r.ok) { setProblem(r.problem); return }
      if (r.confirm) go("confirm"); else onSignedIn()
    })
  }
  const resend = () => void run(async () => {
    const failed = await auth.resendConfirmation(address)
    if (failed) setProblem(failed); else setNote(c.confirm.resent)
  })
  const forgot = (e: FormEvent) => {
    e.preventDefault()
    if (!emailOk()) return
    setFieldErrors({})
    void run(async () => { const failed = await auth.sendReset(address); if (failed) setProblem(failed); else go("forgot-sent") })
  }
  const sendLink = (e: FormEvent) => {
    e.preventDefault()
    if (!emailOk()) return
    setFieldErrors({})
    void run(async () => { const failed = await auth.sendEmail(address); if (failed) setProblem(failed); else setCodeSent(true) })
  }
  const verify = (e: FormEvent) => {
    e.preventDefault()
    void run(async () => { const failed = await auth.verifyCode(address, code.trim()); if (failed) setProblem(failed); else onSignedIn() })
  }
  const emailField = <Field label={c.email} name="email" type="email" {...(view === "signin" ? { defaultValue: email } : { value: email })} autoComplete="username" autoFocus required error={fieldErrors.email} onChange={e => { setEmail(e.target.value); setFieldErrors(f => ({ ...f, email: undefined })) }} />
  const ctx = context ? <div className="server-context">{context}</div> : null

  if (view === "signup") return <AuthLayout title={c.signUp.title} demo below={<>{c.signUp.haveAccount} <Quiet onClick={() => go("signin")} testId="to-sign-in">{c.signUp.signIn}</Quiet></>}>
    {ctx}
    <p className="server-nocard" data-testid="signup-no-card">{c.signUp.noCard}</p>
    <form noValidate onSubmit={signUp} className="server-form" data-testid="sign-up">
      {emailField}
      <Field label={c.password} type="password" value={password} autoComplete="new-password" required minLength={8} hint={c.passwordHint} error={fieldErrors.password} onChange={e => { setPassword(e.target.value); setFieldErrors(f => ({ ...f, password: undefined })) }} />
      <Field label={c.confirmPassword} type="password" value={confirm} autoComplete="new-password" required error={fieldErrors.confirm} onChange={e => { setConfirm(e.target.value); setFieldErrors(f => ({ ...f, confirm: undefined })) }} />
      <AgreeBox checked={agreed} error={agreeError} onChange={on => { setAgreed(on); if (on) setAgreeError(null) }} />
      <Problem text={problem} />
      <Submit busy={busy} label={c.signUp.submit} busyLabel={c.signUp.busy} disabled={!agreed} />
    </form>
  </AuthLayout>

  if (view === "confirm") return <AuthLayout title={c.confirm.title}>
    {ctx}
    <p className="server-lead" data-testid="confirm-sent">{fill(c.confirm.body, { email: address })}</p>
    <Problem text={problem} />
    {note && <p role="status" className="server-note">{note}</p>}
    <div className="server-actions">
      <button type="button" className="btn server-submit" onClick={resend} disabled={busy}>{c.confirm.resend}</button>
      <Quiet onClick={() => go("signin")}>{c.confirm.back}</Quiet>
    </div>
  </AuthLayout>

  if (view === "forgot") return <AuthLayout title={c.forgot.title}>
    <form noValidate onSubmit={forgot} className="server-form" data-testid="forgot">
      {emailField}
      <Problem text={problem} />
      <Submit busy={busy} label={c.forgot.submit} busyLabel={c.forgot.busy} />
    </form>
    <div className="server-links"><Quiet onClick={() => go("signin")}>{c.forgot.back}</Quiet></div>
  </AuthLayout>

  if (view === "forgot-sent") return <AuthLayout title={c.confirm.title}>
    <p className="server-lead" role="status">{fill(c.forgot.sent, { email: address })}</p>
    <div className="server-links"><Quiet onClick={() => go("signin")}>{c.forgot.back}</Quiet></div>
  </AuthLayout>

  if (view === "link") return <AuthLayout title={c.link.title}>
    {ctx}
    {!codeSent ? <form noValidate onSubmit={sendLink} className="server-form" data-testid="sign-in">
      {emailField}
      <Problem text={problem} />
      <Submit busy={busy} label={c.link.send} busyLabel={c.link.sending} />
    </form> : <form noValidate onSubmit={verify} className="server-form" data-testid="sign-in-code">
      <p className="server-lead" role="status">{c.link.sent}</p>
      <Field label={c.link.code} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]*" maxLength={10} autoFocus value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ""))} />
      <Problem text={problem} />
      <Submit busy={busy} label={c.link.verify} disabled={code.length < 6} />
      <div className="server-links"><Quiet onClick={() => { setCodeSent(false); setCode(""); setProblem(null) }}>{c.link.other}</Quiet></div>
    </form>}
    <div className="server-links"><Quiet onClick={() => go("signin")}>{c.link.password}</Quiet></div>
  </AuthLayout>

  return <AuthLayout title={c.signIn.title} demo below={<>{c.signIn.noAccount} <Quiet onClick={() => go("signup")} testId="to-sign-up">{c.signIn.create}</Quiet></>}>
    {ctx}
    <form key="password-sign-in" noValidate onSubmit={signIn} className="server-form" data-testid="sign-in-password">
      {emailField}
      <Field label={c.password} name="password" type="password" autoComplete="current-password" required error={fieldErrors.password} onChange={() => setFieldErrors(f => ({ ...f, password: undefined }))} />
      <Problem text={problem} />
      {unconfirmed && <button type="button" className="btn server-submit" onClick={resend} disabled={busy}>{c.signIn.resend}</button>}
      {note && <p role="status" className="server-note">{note}</p>}
      <Submit busy={busy} label={c.signIn.submit} busyLabel={c.signIn.busy} />
    </form>
    <div className="server-links">
      <Quiet onClick={() => go("forgot")} testId="to-forgot">{c.signIn.forgot}</Quiet>
      <Quiet onClick={() => go("link")} testId="to-link">{c.signIn.withLink}</Quiet>
    </div>
  </AuthLayout>
}

/** After a reset link: choose the new password. */
export function SetPassword({ auth, onDone }: { auth: Auth; onDone: () => void }) {
  const [password, setPassword] = useState("")
  const [confirm, setConfirm] = useState("")
  const [errors, setErrors] = useState<{ password?: string; confirm?: string }>({})
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const save = async (e: FormEvent) => {
    e.preventDefault()
    const found = passwordProblems(password, confirm)
    setErrors(found)
    if (found.password || found.confirm) return
    setBusy(true); setProblem(null)
    const failed = await auth.setPassword(password)
    setBusy(false)
    if (failed) setProblem(failed); else onDone()
  }
  return <AuthLayout title={c.recovery.title}>
    <form noValidate onSubmit={e => void save(e)} className="server-form" data-testid="set-password">
      <Field label={c.newPassword} type="password" value={password} autoComplete="new-password" autoFocus required hint={c.passwordHint} error={errors.password} onChange={e => { setPassword(e.target.value); setErrors(f => ({ ...f, password: undefined })) }} />
      <Field label={c.confirmPassword} type="password" value={confirm} autoComplete="new-password" required error={errors.confirm} onChange={e => { setConfirm(e.target.value); setErrors(f => ({ ...f, confirm: undefined })) }} />
      <Problem text={problem} />
      <Submit busy={busy} label={c.recovery.submit} busyLabel={c.recovery.busy} />
    </form>
  </AuthLayout>
}

/** Signed in with an older (or no) accepted policy version: agree to the current Privacy Policy before anything else. */
export function PolicyUpdate({ auth, email, onDone, onSignOut }: { auth: Auth; email: string | null; onDone: () => void; onSignOut: () => void }) {
  const [agreed, setAgreed] = useState(false)
  const [agreeError, setAgreeError] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const save = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    if (!agreed) { setAgreeError(c.policyUpdate.mustAgree); return }
    setBusy(true); setProblem(null)
    const failed = await auth.acceptPolicy(policyAcceptance())
    setBusy(false)
    if (failed) setProblem(failed); else onDone()
  }
  return <AuthLayout title={c.policyUpdate.title} below={<SignedInAs email={email} onSignOut={onSignOut} />}>
    <form noValidate onSubmit={e => void save(e)} className="server-form" data-testid="policy-update">
      <p className="server-lead">{c.policyUpdate.body}</p>
      <AgreeBox checked={agreed} error={agreeError} onChange={on => { setAgreed(on); if (on) setAgreeError(null) }} />
      <Problem text={problem} />
      <Submit busy={busy} label={c.policyUpdate.submit} busyLabel={c.policyUpdate.busy} disabled={!agreed} />
    </form>
  </AuthLayout>
}

/** Signed in, no club and no invite in the address: create a club or join one. */
export function StartChoice({ email, onCreate, onJoin, onSignOut }: { email: string | null; onCreate: () => void; onJoin: (invite: Invite) => void; onSignOut: () => void }) {
  const [joining, setJoining] = useState(false)
  const [text, setText] = useState("")
  const [error, setError] = useState<string | null>(null)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const invite = parseInvite(text)
    if (!invite) { setError(c.start.badInvite); return }
    onJoin(invite)
  }
  return <AuthLayout title={c.start.title} demo below={<SignedInAs email={email} onSignOut={onSignOut} />}>
    <p className="server-nocard" data-testid="start-no-card">{c.start.noCard} <a href={PRICING_PATH} className="server-policy-link">{c.pricing}</a></p>
    {!joining ? <div className="server-choices" data-testid="start-choice">
      <button type="button" className="server-choice" onClick={onCreate} data-testid="choose-create"><ChoiceIcon kind="create" /><span>{c.start.create}</span></button>
      <button type="button" className="server-choice" onClick={() => setJoining(true)} data-testid="choose-join"><ChoiceIcon kind="join" /><span>{c.start.join}</span></button>
    </div> : <form noValidate onSubmit={submit} className="server-form" data-testid="join-code">
      <Field label={c.start.invite} value={text} autoFocus autoComplete="off" spellCheck={false} error={error} onChange={e => { setText(e.target.value); setError(null) }} />
      <Submit busy={false} label={c.start.continue} />
      <div className="server-links"><Quiet onClick={() => { setJoining(false); setError(null) }}>{c.start.back}</Quiet></div>
    </form>}
  </AuthLayout>
}

function ChoiceIcon({ kind }: { kind: "create" | "join" }) {
  return <svg viewBox="0 0 24 24" aria-hidden="true" className="server-choice-icon" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
    {kind === "create" ? <path d="M12 5v14M5 12h14" /> : <path d="M8 7a4 4 0 108 0 4 4 0 00-8 0M4 21a8 8 0 0116 0" />}
  </svg>
}

export function SignedInAs({ email, onSignOut }: { email: string | null; onSignOut: () => void }) {
  return <>{email && <span className="server-email">{fill(c.account.label, { email })}</span>} <Quiet onClick={onSignOut} testId="sign-out">{c.account.signOut}</Quiet></>
}

/**
 * One club per account (docs/adr/0001-one-club-per-account.md): the server refused to join another club (`join`) or to create
 * one (`create`) because this account already belongs to a club. Open that club, or sign out to use another email.
 */
export function OneClub({ email, join, onOpen, onSignOut }: { email: string | null; join: boolean; onOpen: () => void; onSignOut: () => void }) {
  return <AuthLayout title={c.oneClub.title} below={<SignedInAs email={email} onSignOut={onSignOut} />}>
    <p role="alert" className="server-lead" data-testid="one-club">{join ? c.oneClub.join : c.oneClub.create}</p>
    <button type="button" className="btn btn-primary server-submit" onClick={onOpen} data-testid="open-my-club">{c.oneClub.open}</button>
  </AuthLayout>
}

/**
 * An invite link opened by an account that already holds a seat in that club (for example its president testing the link): say
 * so, instead of opening the club without a word. Sign out leads back to the club's seats for the officer's own account.
 */
export function AlreadyMember({ email, club, role, onOpen, onSignOut }: { email: string | null; club: string | null; role: string | null; onOpen: () => void; onSignOut: () => void }) {
  const name = club ?? c.alreadyMember.clubFallback
  return <AuthLayout title={club ? fill(c.alreadyMember.title, { club }) : c.alreadyMember.titleFallback}
    below={email ? <span className="server-email">{fill(c.account.label, { email })}</span> : undefined}>
    <p role="alert" className="server-lead" data-testid="already-member">{role ? fill(c.alreadyMember.body, { club: name, role }) : fill(c.alreadyMember.bodyNoRole, { club: name })}</p>
    <div className="server-actions">
      <button type="button" className="btn btn-primary server-submit" onClick={onOpen} data-testid="open-my-club">{c.alreadyMember.open}</button>
      <button type="button" className="btn server-submit" onClick={onSignOut} data-testid="already-member-sign-out">{c.alreadyMember.signOut}</button>
    </div>
  </AuthLayout>
}

/**
 * An invite link: the club's name and its open officer seats. Signed out, Continue leads to the account screens, and an officer
 * who already joined (for example on another device) signs in from the quiet link without picking a seat again.
 */
export function JoinSeats({ seats, person, error, signedIn, email, onPick, onContinue, onSkip, onSignOut, onSignIn }: {
  seats: SeatsResponse; person: string | null; error: string | null; signedIn: boolean; email: string | null
  onPick: (person: string) => void; onContinue: () => Promise<void>; onSkip: () => void; onSignOut: () => void; onSignIn: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [missing, setMissing] = useState(false)
  const below = signedIn ? <SignedInAs email={email} onSignOut={onSignOut} /> : undefined
  const signIn = signedIn ? null : <div className="server-links"><Quiet onClick={onSignIn} testId="join-sign-in">{c.join.haveAccount}</Quiet></div>
  if (!seats.seats.length) return <AuthLayout title={fill(c.join.title, { club: seats.club })} below={below}>
    <p className="server-lead">{c.join.none}</p>
    {signedIn && <button type="button" className="btn server-submit" onClick={onSkip}>{c.join.open}</button>}
    {signIn}
  </AuthLayout>
  return <AuthLayout title={fill(c.join.title, { club: seats.club })} below={below} wide>
    <form noValidate className="server-form" data-testid="join" onSubmit={async e => {
      e.preventDefault()
      if (!person) { setMissing(true); return }
      setBusy(true); await onContinue(); setBusy(false)
    }}>
      <fieldset className="server-seats" aria-describedby={missing && !person ? "server-seat-err" : undefined}>
        <legend>{c.join.who}</legend>
        {seats.seats.map(seat => <label key={seat.personId} className="server-seat">
          <input type="radio" name="seat" value={seat.personId} checked={person === seat.personId} onChange={() => { setMissing(false); onPick(seat.personId) }} />
          <span className="server-seat-text"><b>{seat.role || seat.name}</b>{seat.role && seat.name && <span className="muted">{seat.name}</span>}</span>
        </label>)}
      </fieldset>
      {missing && !person && <p id="server-seat-err" className="server-field-err">{c.join.pick}</p>}
      <Problem text={error} />
      <Submit busy={busy} label={signedIn ? c.join.join : c.join.continue} />
      {signedIn && <div className="server-links"><Quiet onClick={onSkip} testId="join-back">{c.start.back}</Quiet></div>}
      {signIn}
    </form>
  </AuthLayout>
}
