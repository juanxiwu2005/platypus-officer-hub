import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { clearSettingsDrafts } from "../../components/settings/draftRecovery"
import { clearAskChats } from "../../lib/askStorage"
import { FOUNDER_START } from "../../onboarding/target"
import type { ClubSnapshot, SeatsResponse } from "../contract"
import { AccountFlow, AuthLayout, AlreadyMember, JoinSeats, OneClub, PolicyUpdate, SetPassword, StartChoice, type AccountView } from "./AccountScreens"
import { PRIVACY_POLICY_VERSION } from "./consent"
import { ClubApiError, clubApi } from "./api"
import { setApiToken } from "../../lib/api"
import { restorePage, type Auth } from "./auth"
import { fill, serverCopy as c } from "./copy"
import { clearPendingJoin, inviteInAddress, joinHash, readPendingJoin, savePendingJoin } from "./forms"
import type { WorkspaceData } from "./Workspace"

/**
 * Server mode (server migration step 1, docs/server-migration/PLAN.md): sign in or create an account, then join a club from an
 * invite, choose between creating a club and joining one, or open the club this account belongs to. The app itself is unchanged;
 * its store talks to the server through ClubSync.
 *
 * An invite link opened while signed out shows the club's open seats first; the chosen seat is kept (PENDING_JOIN_KEY) through
 * sign-up and the email confirmation, and the join completes at the next signed-in start from that link. A saved seat found
 * without its link in the address (another person may have picked it on this computer) is shown, never claimed silently.
 */
type JoinPhase = { kind: "join"; invite: string; seats: SeatsResponse; person: string | null; error: string | null; signedIn: boolean; email: string | null }
type SignInPhase = { kind: "signin"; error: string | null; view?: AccountView; seat?: JoinPhase; attempt?: number }
type Phase =
  | { kind: "starting"; account?: SignInPhase }
  | SignInPhase
  | { kind: "recovery" }
  /** The account accepted an older Privacy Policy version (or none): it agrees to the current one before anything else. */
  | { kind: "policy"; email: string | null }
  | { kind: "choose"; email: string | null }
  | JoinPhase
  /** `home`: the invite link is not valid; the button leaves the link and continues to sign-in or the account's own club. */
  | { kind: "failed"; message: string; reload?: boolean; home?: boolean }
  /** One club per account: joining (`join`) or creating another club was refused because this account already has one. */
  | { kind: "otherClub"; email: string | null; join: boolean }
  /**
   * The signed-in account already holds a seat in the invite's club (the server said `already_member`), for example a president
   * who opened their own club's invite link. Said plainly instead of quietly opening the club; `invite` is kept so signing out
   * shows the seats again for the officer's own account.
   */
  | { kind: "alreadyMember"; email: string | null; invite: string; club: string | null; role: string | null }
  | ({ kind: "ready"; email: string | null; Workspace: typeof import("./Workspace").Workspace } & WorkspaceData)

export const CLUB_KEY = "platypus.server.club"

const welcomeHash = "#/welcome/member/invitation"
/** Replace the page address with the app's root without a history entry (no router is mounted on these screens). */
const leaveForRoot = () => window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}#/`)
/** How long Sign out waits for the last changes to save before it asks. */
const SIGN_OUT_WAIT_MS = 5_000
async function settled(sync: { readonly busy: boolean }) {
  const end = Date.now() + SIGN_OUT_WAIT_MS
  while (sync.busy && Date.now() < end) await new Promise(resolve => setTimeout(resolve, 100))
}
// Loaded only when the question is asked, so the sign-in screens stay small.
const ConfirmDialog = lazy(() => import("../../components/workflowLibrary/ConfirmDialog").then(m => ({ default: m.ConfirmDialog })))
const openSeat = (seats: SeatsResponse, person: string | null | undefined) => person && seats.seats.some(s => s.personId === person) ? person : null
/** The club's name and the account's role in it, from the account's own club (one club per account). */
const seatOf = (snapshot: ClubSnapshot | null | undefined): { club: string | null; role: string | null } => {
  const state = snapshot?.state
  const person = state?.people.find(p => p.id === snapshot?.personId)
  return { club: state?.org.name?.trim() || null, role: state?.roles.find(r => r.id === person?.roleId)?.displayName?.trim() || null }
}
const shown = (e: unknown) => e instanceof ClubApiError && e.status !== 0 && e.status < 500 ? e.message : c.failed
// A quick failure can be batched before the loading screen mounts. Open a fresh password form for each failed attempt.
const signInAgain = (error: string, account?: SignInPhase): SignInPhase =>
  ({ kind: "signin", view: "signin", seat: account?.seat, attempt: (account?.attempt ?? 0) + 1, error })

export function ServerRoot({ auth }: { auth: Auth }) {
  const api = useMemo(() => clubApi(() => auth.token(), "/api/club", previous => auth.refresh(previous)), [auth])
  const [phase, setPhase] = useState<Phase>({ kind: "starting" })
  // The AI endpoints answer only signed-in club members in server mode (netlify/lib/aiAccess.mts); /api calls carry the token.
  useEffect(() => { setApiToken(() => auth.token()); return () => setApiToken(null) }, [auth])

  const current = useRef<{ controller: AbortController; workspace?: WorkspaceData } | null>(null)
  const manualSignOut = useRef(false)
  // Sign out while changes are still saving: waiting (one wait at a time), then asking whether to sign out anyway.
  const waitingSignOut = useRef(false)
  const [askSignOut, setAskSignOut] = useState(false)
  const invalidate = useCallback(() => {
    setAskSignOut(false)
    current.current?.controller.abort()
    current.current?.workspace?.sync.stop()
    current.current = null
  }, [])
  const nextOperation = useCallback(() => {
    invalidate()
    const controller = new AbortController()
    current.current = { controller }
    return controller.signal
  }, [invalidate])

  const open = useCallback(async (signal: AbortSignal, email: string | null, snapshot: ClubSnapshot | null) => {
    const { Workspace, createWorkspace } = await import("./Workspace")
    if (signal.aborted || !current.current) return
    const workspace = createWorkspace(api, snapshot)
    if (snapshot) remember(snapshot.clubId)
    workspace.sync.onCreated(created => remember(created.clubId))
    current.current.workspace = workspace
    setPhase({ kind: "ready", email, Workspace, ...workspace })
  }, [api])

  /** Claim the seat, then open the member welcome. A taken seat goes back to the seat list with the server's message. */
  const joinSeat = useCallback(async (signal: AbortSignal, invite: string, person: string, email: string | null) => {
    try {
      const joined = await api.join(invite, person, signal)
      if (signal.aborted) return
      clearPendingJoin()
      window.location.hash = welcomeHash
      await open(signal, email, joined.snapshot)
    } catch (e) {
      if (signal.aborted) return
      if (!(e instanceof ClubApiError)) throw e
      if (e.reason === "already_member") {
        // Before 2026-12-12 this opened the club without a word, so a president testing the link landed on the dashboard.
        clearPendingJoin()
        const loaded = await api.bootstrap(remembered() ?? undefined, signal).catch(() => null)
        if (signal.aborted) return
        setPhase({ kind: "alreadyMember", email, invite, ...seatOf(loaded?.snapshot) })
        return
      }
      if (e.reason === "already_in_other_club") { clearPendingJoin(); setPhase({ kind: "otherClub", email, join: true }); return }
      if (e.reason === "seat_taken") {
        clearPendingJoin()
        window.location.hash = joinHash({ invite, person: null })
        const seats = await api.seats(invite, signal)
        if (!signal.aborted) setPhase({ kind: "join", invite, seats, person: null, error: e.message, signedIn: true, email })
        return
      }
      if (e.reason === "seat_email") {
        // Owner decision O-1: the seat keeps its place in the list, and the account may sign out to use the saved address.
        clearPendingJoin()
        const seats = await api.seats(invite, signal)
        if (!signal.aborted) setPhase({ kind: "join", invite, seats, person: openSeat(seats, person), error: c.join.seatEmail, signedIn: true, email })
        return
      }
      if (e.reason === "invalid") {
        clearPendingJoin()
        try {
          const seats = await api.seats(invite, signal)
          if (!signal.aborted) setPhase({ kind: "join", invite, seats, person: openSeat(seats, person),
            error: "This account could not claim the selected seat. Sign in with the email address that received the invitation.", signedIn: true, email })
        } catch (seatError) {
          if (signal.aborted) return
          if (seatError instanceof ClubApiError && seatError.reason === "invalid") setPhase({ kind: "failed", message: c.join.invalid, home: true })
          else setPhase({ kind: "failed", message: shown(seatError) })
        }
        return
      }
      throw e
    }
  }, [api, open])

  const failed = useCallback(async (signal: AbortSignal, e: unknown, account?: SignInPhase) => {
    if (signal.aborted) return
    // clubApi has already tried a token refresh. A genuine 401 or lost session returns to sign-in.
    if (e instanceof ClubApiError && e.reason === "signin") {
      clearSettingsDrafts()
      clearAskChats()
      if (!signal.aborted) setPhase(signInAgain(c.sync.signin, account))
      return
    }
    if (e instanceof ClubApiError && e.reason === "not_member") clearSettingsDrafts()
    if (e instanceof ClubApiError && e.reason === "invalid" && inviteInAddress(window.location.hash)) {
      // Before 2026-12-15 the only button was Try again, which opened the same link and failed again.
      setPhase({ kind: "failed", message: c.join.invalid, home: true })
      return
    }
    // The preview site's own sign-in lapsed: only reloading the page unlocks it, and the Platypus session stays.
    setPhase({ kind: "failed", message: shown(e), ...(e instanceof ClubApiError && e.reason === "locked" ? { reload: true } : {}) })
  }, [])

  const begin = useCallback(async (account?: SignInPhase): Promise<void> => {
    const signal = nextOperation()
    setPhase({ kind: "starting", account })
    try {
      const session = await auth.start()
      if (signal.aborted) return
      if (session.signedIn && session.recovery) { clearSettingsDrafts(); setPhase({ kind: "recovery" }); return }
      if (session.signedIn && session.policyVersion !== PRIVACY_POLICY_VERSION) { setPhase({ kind: "policy", email: session.email }); return }
      if (session.signedIn) restorePage()
      const address = inviteInAddress(window.location.hash)
      let pending = readPendingJoin()
      // A seat saved for another invite does not belong to this link.
      if (pending && address && address.invite !== pending.invite) { clearPendingJoin(); pending = null }
      if (!session.signedIn) {
        clearSettingsDrafts()
        if (account) {
          setPhase(signInAgain(c.signIn.sessionLost, account))
          return
        }
        if (address) {
          const seats = await api.seats(address.invite, signal)
          if (signal.aborted) return
          const person = openSeat(seats, pending?.invite === address.invite ? pending.person : address.person)
          setPhase({ kind: "join", invite: address.invite, seats, person, error: session.linkError, signedIn: false, email: null })
          return
        }
        setPhase({ kind: "signin", error: session.linkError })
        return
      }
      // A seat chosen before signing up survives email confirmation and is claimed when the account signs in from that link (the
      // confirmation link always carries the invite).
      if (pending && address) { await joinSeat(signal, pending.invite, pending.person, session.email); return }
      // Without the link in the address the saved seat may be another visitor's on a shared computer: show it, and the person
      // presses Join (or Back, which forgets it). Before 2026-12-15 it was claimed for whichever account signed in next.
      if (pending) {
        const seats = await api.seats(pending.invite, signal).catch((e: unknown) => {
          if (e instanceof ClubApiError && e.reason === "invalid") return null
          throw e
        })
        if (signal.aborted) return
        if (seats) {
          setPhase({ kind: "join", invite: pending.invite, seats, person: openSeat(seats, pending.person), error: null, signedIn: true, email: session.email })
          return
        }
        clearPendingJoin()
      }
      if (address) {
        const seats = await api.seats(address.invite, signal)
        if (!signal.aborted) setPhase({ kind: "join", invite: address.invite, seats, person: openSeat(seats, address.person), error: null, signedIn: true, email: session.email })
        return
      }
      const preferred = remembered()
      void import("./Workspace").catch(() => { /* Report the error if this session opens the workspace. */ })
      const loaded = await api.bootstrap(preferred ?? undefined, signal)
      if (signal.aborted) return
      if (!loaded.snapshot) {
        clearSettingsDrafts()
        // Reloading in the middle of founder setup keeps the founder there.
        if (window.location.hash.startsWith("#/welcome/founder")) await open(signal, loaded.email, null)
        else setPhase({ kind: "choose", email: loaded.email })
        return
      }
      if (window.location.hash.startsWith("#/join")) window.location.hash = "#/"
      await open(signal, loaded.email, loaded.snapshot)
    } catch (e) { await failed(signal, e, account) }
  }, [auth, api, nextOperation, open, joinSeat, failed])

  useEffect(() => {
    const off = auth.onSignedOut(() => {
      if (manualSignOut.current) return
      clearSettingsDrafts()
      clearAskChats()
      invalidate()
      setPhase(before => before.kind === "signin" || (before.kind === "join" && !before.signedIn)
        ? before : signInAgain(c.sync.signin, before.kind === "starting" ? before.account : undefined))
    })
    void begin()
    return () => { off(); invalidate() }
  }, [auth, begin, invalidate])

  /** `anyway`: the person confirmed signing out with changes that are not saved yet. */
  const signOut = useCallback(async (anyway = false) => {
    const sync = current.current?.workspace?.sync
    if (!anyway && sync?.busy) {
      if (waitingSignOut.current) return
      waitingSignOut.current = true
      try { await settled(sync) } finally { waitingSignOut.current = false }
      // Still saving (for example while offline): stopping now would drop those changes, so ask first.
      if (sync.busy && current.current?.workspace?.sync === sync) { setAskSignOut(true); return }
    }
    const signal = nextOperation()
    clearSettingsDrafts()
    clearAskChats()
    clearPendingJoin()
    setPhase({ kind: "starting" })
    try {
      manualSignOut.current = true
      await auth.signOut()
      // The next account starts at the root, not on the last page (for example founder setup). An invite link stays.
      if (!inviteInAddress(window.location.hash)) leaveForRoot()
      if (!signal.aborted && inviteInAddress(window.location.hash)) void begin()
      else if (!signal.aborted) setPhase({ kind: "signin", error: null })
    } catch (e) { await failed(signal, e) }
    finally { manualSignOut.current = false }
  }, [auth, begin, failed, nextOperation])

  if (phase.kind === "starting") return <AuthLayout title={c.loading}><span className="spin" role="status" aria-label={c.loading} /></AuthLayout>
  if (phase.kind === "failed") return <AuthLayout title={c.failedTitle}>
    <p role="alert" className="server-lead">{phase.message}</p>
    <button type="button" className="btn btn-primary server-submit" onClick={() => {
      if (phase.reload) window.location.reload()
      else if (phase.home) { leaveForRoot(); clearPendingJoin(); void begin() }
      else void begin()
    }}>{phase.reload ? c.sync.reload : phase.home ? c.join.continueHome : c.retry}</button>
  </AuthLayout>
  if (phase.kind === "otherClub") return <OneClub email={phase.email} join={phase.join} onSignOut={() => void signOut()}
    onOpen={() => { window.location.hash = "#/"; void begin() }} />
  if (phase.kind === "alreadyMember") return <AlreadyMember email={phase.email} club={phase.club} role={phase.role}
    onOpen={() => { window.location.hash = "#/"; void begin() }}
    onSignOut={() => { window.location.hash = joinHash({ invite: phase.invite, person: null }); void signOut() }} />
  if (phase.kind === "recovery") return <SetPassword auth={auth} onDone={() => void begin()} />
  if (phase.kind === "policy") return <PolicyUpdate auth={auth} email={phase.email} onDone={() => void begin()} onSignOut={() => void signOut()} />
  if (phase.kind === "signin") {
    const seat = phase.seat
    const chosen = seat?.seats.seats.find(s => s.personId === seat.person)
    const context = seat && chosen ? <>
      <span>{fill(c.join.joining, { club: seat.seats.club, role: chosen.role || chosen.name })}</span>
      <button type="button" className="server-link" onClick={() => setPhase(seat)} data-testid="change-seat">{c.join.change}</button>
    </> : undefined
    return <AccountFlow key={`${phase.view ?? "signin"}-${phase.attempt ?? 0}`} auth={auth} error={phase.error} initial={phase.view} context={context} onSignedIn={() => void begin(phase)} />
  }
  if (phase.kind === "choose") return <StartChoice email={phase.email} onSignOut={() => void signOut()}
    onCreate={() => {
      const signal = nextOperation()
      window.location.hash = `#${FOUNDER_START}`
      setPhase({ kind: "starting" })
      void open(signal, phase.email, null).catch(e => failed(signal, e))
    }}
    onJoin={invite => { window.location.hash = joinHash(invite); void begin() }} />
  if (phase.kind === "join") return <JoinSeats seats={phase.seats} person={phase.person} error={phase.error} signedIn={phase.signedIn} email={phase.email}
    onPick={person => setPhase({ ...phase, person, error: null })}
    onSkip={() => { clearPendingJoin(); window.location.hash = "#/"; void begin() }}
    onSignOut={() => void signOut()}
    onSignIn={() => {
      // An officer who already joined signs in without picking a seat; the link leaves the address so the club opens next.
      clearPendingJoin()
      leaveForRoot()
      setPhase({ kind: "signin", error: null })
    }}
    onContinue={async () => {
      if (!phase.person) return
      if (!phase.signedIn) {
        // Keep the seat through sign-up and the confirmation email; the address keeps it for the emailed link's return.
        savePendingJoin({ invite: phase.invite, person: phase.person })
        window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}${joinHash({ invite: phase.invite, person: phase.person })}`)
        setPhase({ kind: "signin", error: null, view: "signup", seat: { ...phase, error: null } })
        return
      }
      const signal = nextOperation()
      try { await joinSeat(signal, phase.invite, phase.person, phase.email) }
      catch (e) { if (!signal.aborted) setPhase({ ...phase, error: shown(e) }) }
    }} />
  return <>
    <phase.Workspace state={phase.state} sync={phase.sync} email={phase.email} importRequest={api.playbookImport} communityRequest={api.playbookCommunity} onSignOut={() => void signOut()}
      onOtherClub={() => {
        invalidate()
        setPhase({ kind: "otherClub", email: phase.email, join: false })
      }} />
    {askSignOut && <Suspense fallback={null}>
      <ConfirmDialog title={c.account.unsavedTitle} message={c.account.unsavedSignOut} confirmLabel={c.account.signOut} danger
        onConfirm={() => void signOut(true)} onCancel={() => setAskSignOut(false)} />
    </Suspense>}
  </>
}

function remember(clubId: string) { try { window.localStorage.setItem(CLUB_KEY, clubId) } catch { /* storage unavailable: the first club opens */ } }
function remembered(): string | null { try { return window.localStorage.getItem(CLUB_KEY) } catch { return null } }
