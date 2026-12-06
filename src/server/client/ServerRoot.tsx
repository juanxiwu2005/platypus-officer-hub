import { useCallback, useEffect, useMemo, useState } from "react"
import { HashRouter } from "react-router-dom"
import App from "../../App"
import { UiLogger } from "../../components/UiLogger"
import { seedDemo } from "../../data/seed"
import { StoreProvider, useStore } from "../../data/store"
import { looksLikeCalendarLink, readCalendarLink, saveCalendarLink } from "../../lib/calendarLink"
import type { DemoState } from "../../data/types"
import { FOUNDER_START } from "../../onboarding/target"
import type { ClubSnapshot, SeatsResponse } from "../contract"
import { arizonaToday } from "../core"
import { ServerSessionContext } from "../session"
import { AccountFlow, AuthLayout, JoinSeats, OneClub, SetPassword, StartChoice, type AccountView } from "./AccountScreens"
import { ClubApiError, clubApi } from "./api"
import { playbookImportClient, type ImportRequest } from "./playbookImport"
import { createAuth, restorePage } from "./auth"
import type { ServerConfig } from "./config"
import { fill, serverCopy as c } from "./copy"
import { clearPendingJoin, inviteInAddress, joinHash, readPendingJoin, savePendingJoin } from "./forms"
import { ClubSync, POLL_MS, type SyncStatus } from "./sync"

/**
 * Server mode (server migration step 1, docs/server-migration/PLAN.md): sign in or create an account, then join a club from an
 * invite, choose between creating a club and joining one, or open the club this account belongs to. The app itself is unchanged;
 * its store talks to the server through ClubSync.
 *
 * An invite link opened while signed out shows the club's open seats first; the chosen seat is kept (PENDING_JOIN_KEY) through
 * sign-up and the email confirmation, and the join completes at the next signed-in start.
 */
type JoinPhase = { kind: "join"; invite: string; seats: SeatsResponse; person: string | null; error: string | null; signedIn: boolean; email: string | null }
type Phase =
  | { kind: "starting" }
  | { kind: "signin"; error: string | null; view?: AccountView; seat?: JoinPhase }
  | { kind: "recovery" }
  | { kind: "choose"; email: string | null }
  | JoinPhase
  | { kind: "failed"; message: string }
  /** One club per account: joining (`join`) or creating another club was refused because this account already has one. */
  | { kind: "otherClub"; email: string | null; join: boolean }
  | { kind: "ready"; email: string | null; state: DemoState; sync: ClubSync }

export const CLUB_KEY = "platypus.server.club"

/**
 * A calendar link an earlier build kept only in this browser moves to the account once (DECISIONS.md §9c, REVIEW.md §7), so it follows
 * the officer to any device, and the browser copy is then removed. Only for the signed-in seat, never while viewing as someone else,
 * and only when the account has never set a link (`calendarLink` absent; "" means it was removed on purpose).
 */
export function MoveCalendarLink({ sync }: { sync: Pick<ClubSync, "ownPersonId" | "actingAs"> }) {
  const { state, trySave } = useStore()
  const own = sync.ownPersonId
  const me = own ? state.people.find(p => p.id === own) : undefined
  const unset = !!me && !sync.actingAs && state.viewerId === own && me.calendarLink === undefined
  useEffect(() => {
    if (!unset || !own) return
    const link = readCalendarLink(own).trim()
    if (!link || !looksLikeCalendarLink(link)) return
    if (trySave({ type: "saveCalendarLink", personId: own, link }).ok) saveCalendarLink(own, "")
  }, [unset, own, trySave])
  return null
}

const welcomeHash = (invite: string, person: string) => `#/welcome/member/invitation?invite=${encodeURIComponent(invite)}&person=${encodeURIComponent(person)}`
const openSeat = (seats: SeatsResponse, person: string | null | undefined) => person && seats.seats.some(s => s.personId === person) ? person : null
const shown = (e: unknown) => e instanceof ClubApiError && e.status !== 0 && e.status < 500 ? e.message : c.failed

export function ServerRoot({ config }: { config: ServerConfig }) {
  const auth = useMemo(() => createAuth(config), [config])
  const api = useMemo(() => clubApi(() => auth.token(), "/api/club", () => auth.refresh()), [auth])
  const [phase, setPhase] = useState<Phase>({ kind: "starting" })

  const open = useCallback((email: string | null, snapshot: ClubSnapshot | null) => {
    const sync = new ClubSync(api, snapshot)
    const state = snapshot?.state ?? blankStart(arizonaToday(Date.now()))
    if (snapshot) remember(snapshot.clubId)
    sync.onCreated(created => remember(created.clubId))
    setPhase({ kind: "ready", email, state, sync })
  }, [api])

  /** Claim the seat, then open the member welcome. A taken seat goes back to the seat list with the server's message. */
  const joinSeat = useCallback(async (invite: string, person: string, email: string | null, restart: () => void) => {
    try {
      const joined = await api.join(invite, person)
      clearPendingJoin()
      window.location.hash = welcomeHash(invite, person)
      open(email, joined.snapshot)
    } catch (e) {
      if (!(e instanceof ClubApiError)) throw e
      if (e.reason === "already_member") { clearPendingJoin(); window.location.hash = "#/"; restart(); return }
      if (e.reason === "already_in_other_club") { clearPendingJoin(); setPhase({ kind: "otherClub", email, join: true }); return }
      if (e.reason === "seat_taken") {
        clearPendingJoin()
        window.location.hash = joinHash({ invite, person: null })
        const seats = await api.seats(invite)
        setPhase({ kind: "join", invite, seats, person: null, error: e.message, signedIn: true, email })
        return
      }
      if (e.reason === "invalid") { clearPendingJoin(); setPhase({ kind: "failed", message: c.join.invalid }); return }
      throw e
    }
  }, [api, open])

  const begin = useCallback(async (): Promise<void> => {
    setPhase({ kind: "starting" })
    const restart = () => { void begin() }
    try {
      const session = await auth.start()
      if (session.signedIn && session.recovery) { setPhase({ kind: "recovery" }); return }
      if (session.signedIn) restorePage()
      const address = inviteInAddress(window.location.hash)
      const pending = readPendingJoin()
      if (!session.signedIn) {
        if (address) {
          const seats = await api.seats(address.invite)
          const person = openSeat(seats, pending?.invite === address.invite ? pending.person : address.person)
          setPhase({ kind: "join", invite: address.invite, seats, person, error: session.linkError, signedIn: false, email: null })
          return
        }
        setPhase({ kind: "signin", error: session.linkError })
        return
      }
      // A seat chosen before signing up (it survives the email confirmation): claim it now.
      if (pending && (!address || address.invite === pending.invite)) { await joinSeat(pending.invite, pending.person, session.email, restart); return }
      if (address) {
        const seats = await api.seats(address.invite)
        setPhase({ kind: "join", invite: address.invite, seats, person: openSeat(seats, address.person), error: null, signedIn: true, email: session.email })
        return
      }
      const me = await api.me()
      if (!me.clubs.length) {
        // Reloading in the middle of the founder's setup keeps the founder there; otherwise ask what to do.
        if (window.location.hash.startsWith("#/welcome/founder")) open(me.email, null)
        else setPhase({ kind: "choose", email: me.email })
        return
      }
      const chosen = me.clubs.find(club => club.clubId === remembered()) ?? me.clubs[0]
      const loaded = await api.load(chosen.clubId)
      if (!("snapshot" in loaded)) throw new ClubApiError(503, "unavailable", c.failed)
      if (window.location.hash.startsWith("#/join")) window.location.hash = "#/"
      open(me.email, loaded.snapshot)
    } catch (e) {
      // clubApi has already tried a token refresh: "signin" here is a genuine 401 or a session that is gone.
      if (e instanceof ClubApiError && e.reason === "signin") { await auth.signOut(); setPhase({ kind: "signin", error: null }); return }
      if (e instanceof ClubApiError && e.reason === "invalid" && inviteInAddress(window.location.hash)) { setPhase({ kind: "failed", message: c.join.invalid }); return }
      setPhase({ kind: "failed", message: shown(e) })
    }
  }, [auth, api, open, joinSeat])

  useEffect(() => { void begin() }, [begin])
  useEffect(() => auth.onSignedOut(() => setPhase({ kind: "signin", error: null })), [auth])

  const signOut = useCallback(async () => {
    if (phase.kind === "ready") phase.sync.stop()
    clearPendingJoin()
    await auth.signOut()
    setPhase({ kind: "signin", error: null })
  }, [auth, phase])

  if (phase.kind === "starting") return <AuthLayout title={c.loading}><span className="spin" role="status" aria-label={c.loading} /></AuthLayout>
  if (phase.kind === "failed") return <AuthLayout title={c.failedTitle}>
    <p role="alert" className="server-lead">{phase.message}</p>
    <button type="button" className="btn btn-primary server-submit" onClick={() => void begin()}>{c.retry}</button>
  </AuthLayout>
  if (phase.kind === "otherClub") return <OneClub email={phase.email} join={phase.join} onSignOut={() => void signOut()}
    onOpen={() => { window.location.hash = "#/"; void begin() }} />
  if (phase.kind === "recovery") return <SetPassword auth={auth} onDone={() => void begin()} />
  if (phase.kind === "signin") {
    const seat = phase.seat
    const chosen = seat?.seats.seats.find(s => s.personId === seat.person)
    const context = seat && chosen ? <>
      <span>{fill(c.join.joining, { club: seat.seats.club, role: chosen.role || chosen.name })}</span>
      <button type="button" className="server-link" onClick={() => setPhase(seat)} data-testid="change-seat">{c.join.change}</button>
    </> : undefined
    return <AccountFlow key={phase.view ?? "signin"} auth={auth} error={phase.error} initial={phase.view} context={context} onSignedIn={() => void begin()} />
  }
  if (phase.kind === "choose") return <StartChoice email={phase.email} onSignOut={() => void signOut()}
    onCreate={() => { window.location.hash = `#${FOUNDER_START}`; open(phase.email, null) }}
    onJoin={invite => { window.location.hash = joinHash(invite); void begin() }} />
  if (phase.kind === "join") return <JoinSeats seats={phase.seats} person={phase.person} error={phase.error} signedIn={phase.signedIn} email={phase.email}
    onPick={person => setPhase({ ...phase, person, error: null })}
    onSkip={() => { window.location.hash = "#/"; void begin() }}
    onSignOut={() => void signOut()}
    onContinue={async () => {
      if (!phase.person) return
      if (!phase.signedIn) {
        // Keep the seat through sign-up and the confirmation email; the address keeps it for the emailed link's return.
        savePendingJoin({ invite: phase.invite, person: phase.person })
        window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}${joinHash({ invite: phase.invite, person: phase.person })}`)
        setPhase({ kind: "signin", error: null, view: "signup", seat: { ...phase, error: null } })
        return
      }
      try { await joinSeat(phase.invite, phase.person, phase.email, () => void begin()) } catch (e) { setPhase({ ...phase, error: shown(e) }) }
    }} />
  return <Ready phase={phase} importRequest={api.playbookImport} onSignOut={() => void signOut()} onSignInAgain={() => void signOut()}
    onOtherClub={() => setPhase({ kind: "otherClub", email: phase.email, join: false })} />
}

function Ready({ phase, importRequest, onSignOut, onSignInAgain, onOtherClub }: { phase: Extract<Phase, { kind: "ready" }>; importRequest?: ImportRequest; onSignOut: () => void; onSignInAgain: () => void; onOtherClub: () => void }) {
  const { sync } = phase
  const [status, setStatus] = useState<SyncStatus>(sync.status)
  useEffect(() => sync.onStatus(setStatus), [sync])
  // The founder's setup was refused because this account already has a club (e.g. one created in another tab).
  useEffect(() => { if (status.kind === "otherClub") onOtherClub() }, [status, onOtherClub])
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
  // The top bar's Test pill (components/chrome/TestTools.tsx) reads ClubSync and shows only what the server allows.
  const session = useMemo(() => ({ email: phase.email, menu: <AccountMenu email={phase.email} onSignOut={onSignOut} />, test: sync,
    ...(importRequest ? { playbookImport: playbookImportClient(importRequest, () => sync.actingAs ? null : sync.clubId, () => sync.refresh()) } : {}),
  }), [phase.email, onSignOut, sync, importRequest])
  return <ServerSessionContext.Provider value={session}>
    <StoreProvider initial={phase.state} initialLog={[]} remote={sync}>
      <MoveCalendarLink sync={sync} />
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

/**
 * What the founder's setup starts from before the club exists: the standard roles with only the founding member, whose name is left
 * for them to type. No sample officer and none of the sample club's work is copied into a real club (Settings redesign §11.5): every
 * other seat is open until the president names someone. The browser demo's sample club is not built from this.
 */
export function blankStart(today: string): DemoState {
  const s = seedDemo(today, "v2")
  const president = s.people.find(p => p.id === s.viewerId)
  if (!president) return s
  const { activity: _activity, cheers: _cheers, learning: _learning, playbook: _playbook, handoffHistory: _history, reminderRuntime: _reminders, taskAccessGrants: _access, ...rest } = s
  void _activity; void _cheers; void _learning; void _playbook; void _history; void _reminders; void _access
  return {
    ...rest,
    roles: s.roles.map(r => r.holderId === president.id ? r : { ...r, holderId: null }),
    people: [{ ...president, name: "", email: "" }],
    // The same records completeSetup starts empty (src/data/settings.ts): they belong to the sample club's people.
    events: [], nodes: [], nudges: [], contributions: [], contacts: [], organizations: [], interactions: [], funding: [], handoff: null, handoffRoles: [],
    roleTerms: [], archivedRoles: [], feedback: [], changeSets: [], extensionRequests: [], notifications: [], silenceCases: [], protocolLog: [], officerGrants: [],
  }
}

function remember(clubId: string) { try { window.localStorage.setItem(CLUB_KEY, clubId) } catch { /* storage unavailable: the first club opens */ } }
function remembered(): string | null { try { return window.localStorage.getItem(CLUB_KEY) } catch { return null } }
