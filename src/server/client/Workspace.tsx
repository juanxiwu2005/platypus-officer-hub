import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { HashRouter } from "react-router-dom"
import App from "../../App"
import { AppErrorBoundary } from "../../AppErrorBoundary"
import { PilotAnalytics } from "../../pilot/PilotAnalytics"
import { clearSettingsDrafts, discardForeignSettingsDrafts, SettingsDraftRecovery, tabSettingsDrafts } from "../../components/settings/draftRecovery"
import { freshClubStart } from "../../data/newClub"
import { can } from "../../data/capabilities"
import { StoreProvider, useStore } from "../../data/store"
import type { DemoState } from "../../data/types"
import { looksLikeCalendarLink, readCalendarLink, saveCalendarLink } from "../../lib/calendarLink"
import { FOUNDER_START } from "../../onboarding/target"
import type { ClubSnapshot } from "../contract"
import { arizonaToday } from "../../lib/clubDate"
import { ServerSessionContext } from "../session"
import { AccountSetupGate } from "./AccountSetupGate"
import { AuthLayout } from "./AccountScreens"
import { PRIVACY_POLICY_VERSION } from "./consent"
import type { ClubApi } from "./api"
import { fill, serverCopy as c } from "./copy"
import { playbookImportClient, type ImportRequest } from "./playbookImport"
import { playbookCommunityClient } from "./playbookCommunity"
import { ClubSync, POLL_MS, type SyncStatus } from "./sync"
import "../../styles/index.css"

export interface WorkspaceData { state: DemoState; sync: ClubSync }

export function createWorkspace(api: ClubApi, snapshot: ClubSnapshot | null): WorkspaceData {
  return { state: snapshot?.state ?? blankStart(arizonaToday(Date.now())), sync: new ClubSync(api, snapshot) }
}

/**
 * A calendar link an earlier build kept only in this browser moves to the account once (DECISIONS.md §9c, REVIEW.md §7), so it follows
 * the officer to any device, and the browser copy is removed after confirmation. Only for the signed-in seat, never while viewing as someone else,
 * and only when the account has never set a link (`calendarLink` absent; "" means it was removed on purpose).
 */
export function MoveCalendarLink({ sync }: { sync: Pick<ClubSync, "ownPersonId" | "actingAs"> }) {
  const { state, confirmDispatch } = useStore()
  const pending = useRef<string | null>(null)
  const own = sync.ownPersonId
  const me = own ? state.people.find(p => p.id === own) : undefined
  const unset = !!me && !sync.actingAs && state.viewerId === own && me.calendarLink === undefined
  useEffect(() => {
    if (!unset || !own || pending.current === own) return
    const link = readCalendarLink(own).trim()
    if (!link || !looksLikeCalendarLink(link)) return
    pending.current = own
    void confirmDispatch({ type: "saveCalendarLink", personId: own, link, onlyIfUnset: true })
      .then(accepted => { if (accepted && readCalendarLink(own).trim() === link) saveCalendarLink(own, "") })
      .catch(() => { /* Keep the browser copy if the server could not confirm the move. */ })
      .finally(() => { if (pending.current === own) pending.current = null })
  }, [unset, own, confirmDispatch])
  return null
}

/**
 * A reminder email consent records the Privacy Policy version it was given under (`{ policyVersion, acceptedOn }`), and the daily
 * reminder worker sends only under the current version (netlify/lib/reminderEmail.mts). The workspace opens only after this
 * account has accepted the current policy (ServerRoot's policy-update screen), so a person who had allowed reminder emails under
 * an earlier version keeps that choice: it is recorded again once, under the current version and today's date. Only for the
 * signed-in seat, never while viewing as someone else; the server also checks the verified email (src/server/handler.ts).
 */
export function CarryReminderConsent({ sync }: { sync: Pick<ClubSync, "ownPersonId" | "actingAs"> }) {
  const { state, confirmDispatch } = useStore()
  const done = useRef<string | null>(null)
  const own = sync.ownPersonId
  const me = own ? state.people.find(p => p.id === own) : undefined
  const older = !!me?.reminderEmailConsent && me.reminderEmailConsent.policyVersion !== PRIVACY_POLICY_VERSION
  const due = older && !sync.actingAs && state.viewerId === own && can(state, "profile.editOwn")
  useEffect(() => {
    if (!due || !own || done.current === own) return
    done.current = own
    void confirmDispatch({ type: "setReminderEmailConsent", allowed: true })
      .catch(() => { /* The box in My preferences shows unticked; the person can allow reminder emails again there. */ })
  }, [due, own, confirmDispatch])
  return null
}

export function Workspace({ state, sync, email, importRequest, communityRequest, onSignOut, onOtherClub }: WorkspaceData & {
  email: string | null
  importRequest?: ImportRequest
  communityRequest?: ImportRequest
  onSignOut: () => void
  onOtherClub: () => void
}) {
  const [status, setStatus] = useState<SyncStatus>(sync.status)
  const closed = status.kind === "signin" || status.kind === "removed"
  useEffect(() => sync.onStatus(next => {
    if (next.kind === "signin" || next.kind === "removed" || next.kind === "otherClub") clearSettingsDrafts()
    setStatus(next)
  }), [sync])
  // The founder's setup was refused because this account already has a club (e.g. one created in another tab).
  useEffect(() => { if (status.kind === "otherClub") onOtherClub() }, [status, onOtherClub])
  // Other officers' changes: on focus, when the tab becomes visible, and every POLL_MS while it is visible.
  useEffect(() => {
    if (closed) return
    const refresh = () => { if (document.visibilityState === "visible") void sync.refresh() }
    const timer = setInterval(refresh, POLL_MS)
    window.addEventListener("focus", refresh)
    document.addEventListener("visibilitychange", refresh)
    return () => { clearInterval(timer); window.removeEventListener("focus", refresh); document.removeEventListener("visibilitychange", refresh) }
  }, [closed, sync])
  // Before the club exists, only the founder's setup is open.
  useEffect(() => {
    const keep = () => { if (!sync.clubId && !sync.busy && !window.location.hash.startsWith("#/welcome/founder")) window.location.hash = `#${FOUNDER_START}` }
    window.addEventListener("hashchange", keep)
    return () => window.removeEventListener("hashchange", keep)
  }, [sync])
  const [dismissed, setDismissed] = useState<SyncStatus | null>(null)
  // The top bar's Test pill (components/chrome/TestTools.tsx) reads ClubSync and shows only what the server allows.
  const session = useMemo(() => ({ email, menu: <AccountMenu email={email} onSignOut={onSignOut} />, test: sync, taskFiles: sync, assignmentMail: sync, handoverMail: sync, reminderMail: sync, submissionHistory: sync.submissionHistory, clubBackup: sync,
    chatScope: () => {
      const { draftAccountId: accountId, clubId, ownPersonId: personId } = sync
      return accountId && clubId && personId && !sync.actingAs ? { accountId, clubId, personId } : null
    },
    ...(importRequest ? { playbookImport: playbookImportClient(importRequest, () => sync.actingAs ? null : sync.clubId, () => sync.refresh()) } : {}),
    ...(communityRequest ? { playbookCommunity: playbookCommunityClient(communityRequest, () => sync.actingAs ? null : sync.clubId) } : {}),
  }), [email, onSignOut, sync, importRequest, communityRequest])
  if (closed) return <AuthLayout title={status.kind === "signin" ? c.sync.signin : c.sync.removed}>
    <button type="button" className="btn btn-primary server-submit" onClick={onSignOut}>
      {status.kind === "signin" ? c.sync.signInAgain : c.account.signOut}
    </button>
  </AuthLayout>
  return <ServerSessionContext.Provider value={session}>
    <StoreProvider initial={state} initialLog={[]} remote={sync}>
      <MoveCalendarLink sync={sync} />
      <CarryReminderConsent sync={sync} />
      <SettingsDraftBoundary sync={sync}>
        {/* A page error stays inside the club: ClubSync, its unsaved-changes guard and the save line keep running. */}
        <AppErrorBoundary server inner unsaved={() => sync.busy}>
          <HashRouter>
            <AccountSetupGate sync={sync}>
              <PilotAnalytics clubId={sync.clubId} ownPersonId={sync.ownPersonId} actingAs={sync.actingAs}>
                <App />
              </PilotAnalytics>
            </AccountSetupGate>
          </HashRouter>
        </AppErrorBoundary>
      </SettingsDraftBoundary>
    </StoreProvider>
    {status !== dismissed && <SyncLine status={status} onDismiss={() => setDismissed(status)} />}
  </ServerSessionContext.Provider>
}

function SettingsDraftBoundary({ sync, children }: { sync: ClubSync; children: ReactNode }) {
  const { state } = useStore()
  const { draftAccountId: accountId, clubId, ownPersonId: personId } = sync
  const scope = useMemo(() => accountId && clubId && personId ? { accountId, clubId, personId } : null, [accountId, clubId, personId])
  const drafts = useMemo(() => scope ? tabSettingsDrafts(scope, () =>
    sync.draftAccountId === scope.accountId && sync.clubId === scope.clubId && sync.ownPersonId === scope.personId && !sync.actingAs) : null, [scope, sync])
  useEffect(() => {
    if (scope) discardForeignSettingsDrafts(scope)
    else if (clubId && personId) clearSettingsDrafts()
  }, [scope, clubId, personId])
  const ownView = state.viewerId === personId && !sync.actingAs
  return <SettingsDraftRecovery.Provider value={ownView ? drafts : null}>{children}</SettingsDraftRecovery.Provider>
}

function SyncLine({ status, onDismiss }: { status: SyncStatus; onDismiss: () => void }) {
  if (status.kind === "retrying") return <div role="status" className="save-status err server-sync" data-testid="server-sync">{c.sync.retrying}</div>
  if (status.kind === "locked") return <div role="alert" className="save-status err server-sync" data-testid="server-sync">{c.sync.locked} <button type="button" className="btn small" onClick={() => window.location.reload()}>{c.sync.reload}</button></div>
  if (status.kind === "refused") return <div role="alert" className="save-status err server-sync" data-testid="server-sync">{c.sync.refused} <button type="button" className="btn small" onClick={onDismiss}>{c.sync.dismiss}</button></div>
  return null
}

function AccountMenu({ email, onSignOut }: { email: string | null; onSignOut: () => void }) {
  return <div className="server-account" data-testid="server-account">
    {email && <span className="small muted server-account-email" title={fill(c.account.label, { email })}>{email}</span>}
    <button type="button" className="btn small" onClick={onSignOut} data-testid="sign-out">{c.account.signOut}</button>
  </div>
}

/** What the founder's setup starts from before the club exists: see freshClubStart (src/data/newClub.ts). */
export const blankStart = (today: string): DemoState => freshClubStart(today)
