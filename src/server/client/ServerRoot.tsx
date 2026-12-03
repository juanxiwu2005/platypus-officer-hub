import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react"
import { HashRouter } from "react-router-dom"
import App from "../../App"
import { UiLogger } from "../../components/UiLogger"
import { seedDemo } from "../../data/seed"
import { StoreProvider } from "../../data/store"
import type { DemoState } from "../../data/types"
import { FOUNDER_START } from "../../onboarding/target"
import type { ClubSnapshot, SeatsResponse } from "../contract"
import { arizonaToday } from "../core"
import { ServerSessionContext } from "../session"
import { ClubApiError, clubApi } from "./api"
import { createAuth, restorePage } from "./auth"
import type { ServerConfig } from "./config"
import { fill, serverCopy as c } from "./copy"
import { ClubSync, POLL_MS, type SyncStatus } from "./sync"
import { TestingAsBanner, TestViewAsMenu } from "./TestViewAs"

/**
 * Server mode (server migration step 1, docs/server-migration/PLAN.md): sign in, then join a club from an invite, set up a new club,
 * or open the club this account belongs to. The app itself is unchanged; its store talks to the server through ClubSync.
 */
type Phase =
  | { kind: "starting" }
  | { kind: "signin"; error: string | null }
  | { kind: "join"; invite: string; seats: SeatsResponse; person: string | null; error: string | null }
  | { kind: "failed"; message: string }
  | { kind: "ready"; email: string | null; state: DemoState; sync: ClubSync }

export const CLUB_KEY = "platypus.server.club"

/** The invite in the address (#/join?invite=…&person=…), if the page was opened from one. */
export function inviteInAddress(hash: string): { invite: string; person: string | null } | null {
  const m = /^#\/join\?(.*)$/.exec(hash)
  if (!m) return null
  const params = new URLSearchParams(m[1])
  const invite = params.get("invite")
  return invite ? { invite, person: params.get("person") } : null
}

export function ServerRoot({ config }: { config: ServerConfig }) {
  const auth = useMemo(() => createAuth(config), [config])
  const api = useMemo(() => clubApi(() => auth.token()), [auth])
  const [phase, setPhase] = useState<Phase>({ kind: "starting" })

  const open = useCallback((email: string | null, snapshot: ClubSnapshot | null) => {
    const sync = new ClubSync(api, snapshot)
    const state = snapshot?.state ?? blankStart(arizonaToday(Date.now()))
    if (snapshot) remember(snapshot.clubId)
    sync.onCreated(created => remember(created.clubId))
    setPhase({ kind: "ready", email, state, sync })
  }, [api])

  const begin = useCallback(async () => {
    setPhase({ kind: "starting" })
    try {
      const session = await auth.start()
      if (!session.signedIn) { setPhase({ kind: "signin", error: session.linkError }); return }
      restorePage()
      const invite = inviteInAddress(window.location.hash)
      if (invite) {
        const seats = await api.seats(invite.invite)
        setPhase({ kind: "join", invite: invite.invite, seats, person: seats.seats.some(s => s.personId === invite.person) ? invite.person : null, error: null })
        return
      }
      const me = await api.me()
      if (!me.clubs.length) {
        if (!window.location.hash.startsWith("#/welcome/founder")) window.location.hash = `#${FOUNDER_START}`
        open(me.email, null)
        return
      }
      const chosen = me.clubs.find(club => club.clubId === remembered()) ?? me.clubs[0]
      const loaded = await api.load(chosen.clubId)
      if (!("snapshot" in loaded)) throw new ClubApiError(503, "unavailable", c.failed)
      if (window.location.hash.startsWith("#/join")) window.location.hash = "#/"
      open(me.email, loaded.snapshot)
    } catch (e) {
      if (e instanceof ClubApiError && e.reason === "signin") { await auth.signOut(); setPhase({ kind: "signin", error: null }); return }
      if (e instanceof ClubApiError && e.reason === "invalid" && inviteInAddress(window.location.hash)) { setPhase({ kind: "failed", message: c.join.invalid }); return }
      setPhase({ kind: "failed", message: e instanceof ClubApiError && e.status !== 0 && e.status < 500 ? e.message : c.failed })
    }
  }, [auth, api, open])

  useEffect(() => { void begin() }, [begin])
  useEffect(() => auth.onSignedOut(() => setPhase({ kind: "signin", error: null })), [auth])

  const signOut = useCallback(async () => {
    if (phase.kind === "ready") phase.sync.stop()
    await auth.signOut()
    setPhase({ kind: "signin", error: null })
  }, [auth, phase])

  if (phase.kind === "starting") return <Page><p className="small muted" role="status">{c.loading}</p></Page>
  if (phase.kind === "failed") return <Page><p role="alert">{phase.message}</p><div className="action-row"><button type="button" className="btn btn-primary" onClick={() => void begin()}>{c.retry}</button></div></Page>
  if (phase.kind === "signin") return <SignIn auth={auth} error={phase.error} onSignedIn={() => void begin()} />
  if (phase.kind === "join") return <Join phase={phase} onPick={person => setPhase({ ...phase, person, error: null })} onJoin={async () => {
    if (!phase.person) return
    try {
      const joined = await api.join(phase.invite, phase.person)
      window.location.hash = `#/welcome/member/invitation?invite=${encodeURIComponent(phase.invite)}&person=${encodeURIComponent(phase.person)}`
      const me = await api.me()
      open(me.email, joined.snapshot)
    } catch (e) {
      if (e instanceof ClubApiError && e.reason === "already_member") { window.location.hash = "#/"; void begin(); return }
      setPhase({ ...phase, error: e instanceof ClubApiError && e.status !== 0 && e.status < 500 ? e.message : c.failed })
    }
  }} onSkip={() => { window.location.hash = "#/"; void begin() }} />
  return <Ready phase={phase} onSignOut={() => void signOut()} onSignInAgain={() => void signOut()} />
}

function Ready({ phase, onSignOut, onSignInAgain }: { phase: Extract<Phase, { kind: "ready" }>; onSignOut: () => void; onSignInAgain: () => void }) {
  const { sync } = phase
  const [status, setStatus] = useState<SyncStatus>(sync.status)
  useEffect(() => sync.onStatus(setStatus), [sync])
  // Other officers' changes: on focus, when the tab becomes visible, and every POLL_MS while it is visible.
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === "visible") void sync.refresh() }
    const timer = setInterval(refresh, POLL_MS)
    window.addEventListener("focus", refresh)
    document.addEventListener("visibilitychange", refresh)
    return () => { clearInterval(timer); window.removeEventListener("focus", refresh); document.removeEventListener("visibilitychange", refresh); sync.stop() }
  }, [sync])
  // Before the club exists, only the founder's setup is open.
  useEffect(() => {
    const keep = () => { if (!sync.clubId && !sync.busy && !window.location.hash.startsWith("#/welcome/founder")) window.location.hash = `#${FOUNDER_START}` }
    window.addEventListener("hashchange", keep)
    return () => window.removeEventListener("hashchange", keep)
  }, [sync])
  const [dismissed, setDismissed] = useState<SyncStatus | null>(null)
  // Test-mode member switching (TestViewAs.tsx) renders nothing unless the server allows it.
  const session = useMemo(() => ({ email: phase.email, menu: <><TestViewAsMenu sync={sync} /><AccountMenu email={phase.email} onSignOut={onSignOut} /></>, banner: <TestingAsBanner sync={sync} /> }), [phase.email, onSignOut, sync])
  return <ServerSessionContext.Provider value={session}>
    <StoreProvider initial={phase.state} initialLog={[]} remote={sync}>
      <HashRouter>
        <UiLogger />
        <App />
      </HashRouter>
    </StoreProvider>
    {status !== dismissed && <SyncLine status={status} onDismiss={() => setDismissed(status)} onSignInAgain={onSignInAgain} />}
  </ServerSessionContext.Provider>
}

function SyncLine({ status, onDismiss, onSignInAgain }: { status: SyncStatus; onDismiss: () => void; onSignInAgain: () => void }) {
  if (status.kind === "retrying") return <div role="status" className="save-status err server-sync" data-testid="server-sync">{c.sync.retrying}</div>
  if (status.kind === "refused") return <div role="alert" className="save-status err server-sync" data-testid="server-sync">{c.sync.refused} <button type="button" className="btn small" onClick={onDismiss}>{c.sync.dismiss}</button></div>
  if (status.kind === "signin") return <div role="alert" className="save-status err server-sync" data-testid="server-sync">{c.sync.signin} <button type="button" className="btn small" onClick={onSignInAgain}>{c.sync.signInAgain}</button></div>
  if (status.kind === "removed") return <div role="alert" className="save-status err server-sync" data-testid="server-sync">{c.sync.removed}</div>
  return null
}

function AccountMenu({ email, onSignOut }: { email: string | null; onSignOut: () => void }) {
  return <div className="server-account" data-testid="server-account">
    {email && <span className="small muted server-account-email" title={fill(c.account.label, { email })}>{email}</span>}
    <button type="button" className="btn small" onClick={onSignOut} data-testid="sign-out">{c.account.signOut}</button>
  </div>
}

function Page({ children }: { children: ReactNode }) {
  return <div className="shell single"><main id="main"><section className="card server-card">{children}</section></main></div>
}

function SignIn({ auth, error, onSignedIn }: { auth: ReturnType<typeof createAuth>; error: string | null; onSignedIn: () => void }) {
  const [email, setEmail] = useState("")
  const [code, setCode] = useState("")
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(error)
  const send = async (event: FormEvent) => {
    event.preventDefault()
    const address = email.trim()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) { setProblem(c.signIn.badEmail); return }
    setBusy(true); setProblem(null)
    const failed = await auth.sendEmail(address)
    setBusy(false)
    if (failed) setProblem(failed); else setSent(true)
  }
  const verify = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true); setProblem(null)
    const failed = await auth.verifyCode(email.trim(), code.trim())
    setBusy(false)
    if (failed) setProblem(failed); else onSignedIn()
  }
  return <Page>
    <header><h1>{c.signIn.title}</h1></header>
    {!sent ? <form noValidate onSubmit={e => void send(e)} data-testid="sign-in">
      <label className="field">{c.signIn.email}<input type="email" value={email} autoComplete="email" autoFocus required onChange={e => setEmail(e.target.value)} aria-invalid={Boolean(problem) || undefined} /></label>
      {problem && <p role="alert" className="small server-problem">{problem}</p>}
      <div className="action-row"><button type="submit" className="btn btn-primary" disabled={busy}>{busy ? c.signIn.sending : c.signIn.send}</button></div>
    </form> : <form noValidate onSubmit={e => void verify(e)} data-testid="sign-in-code">
      <p className="small" role="status">{c.signIn.sent}</p>
      <label className="field">{c.signIn.code}<input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]*" maxLength={10} value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ""))} /></label>
      {problem && <p role="alert" className="small server-problem">{problem}</p>}
      <div className="action-row">
        <button type="submit" className="btn btn-primary" disabled={busy || code.length < 6}>{c.signIn.verify}</button>
        <button type="button" className="btn" onClick={() => { setSent(false); setCode(""); setProblem(null) }}>{c.signIn.other}</button>
      </div>
    </form>}
  </Page>
}

function Join({ phase, onPick, onJoin, onSkip }: { phase: Extract<Phase, { kind: "join" }>; onPick: (person: string) => void; onJoin: () => Promise<void>; onSkip: () => void }) {
  const [busy, setBusy] = useState(false)
  const { seats } = phase
  return <Page>
    <header><h1>{fill(c.join.title, { club: seats.club })}</h1></header>
    {!seats.seats.length ? <><p>{c.join.none}</p><div className="action-row"><button type="button" className="btn" onClick={onSkip}>{c.join.open}</button></div></> : <form noValidate data-testid="join" onSubmit={async e => { e.preventDefault(); setBusy(true); await onJoin(); setBusy(false) }}>
      <fieldset className="server-seats">
        <legend>{c.join.who}</legend>
        {seats.seats.map(seat => <label key={seat.personId} className="server-seat">
          <input type="radio" name="seat" value={seat.personId} checked={phase.person === seat.personId} onChange={() => onPick(seat.personId)} />
          <span><b>{seat.name}</b> <span className="muted">· {seat.role}</span></span>
        </label>)}
      </fieldset>
      {phase.error && <p role="alert" className="small server-problem">{phase.error}</p>}
      <div className="action-row"><button type="submit" className="btn btn-primary" disabled={busy || !phase.person}>{c.join.join}</button></div>
    </form>}
  </Page>
}

/** What the founder's setup starts from before the club exists: the standard roles, with the president's name left for them to type. */
export function blankStart(today: string): DemoState {
  const s = seedDemo(today, "v2")
  const president = s.people.find(p => p.id === s.viewerId)
  return president ? { ...s, people: s.people.map(p => p.id === president.id ? { ...p, name: "", email: "" } : p) } : s
}

function remember(clubId: string) { try { window.localStorage.setItem(CLUB_KEY, clubId) } catch { /* storage unavailable: the first club opens */ } }
function remembered(): string | null { try { return window.localStorage.getItem(CLUB_KEY) } catch { return null } }
