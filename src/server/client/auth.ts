import { AuthClient, isAuthRetryableFetchError, type AuthError } from "@supabase/auth-js"
import type { ServerConfig } from "./config"
import { serverCopy } from "./copy"
import type { PolicyAcceptance } from "./consent"

/**
 * Sign-in with Supabase Auth (server migration step 1). Accounts use an email and a password; a new account confirms its address
 * through an emailed link before it can sign in, and a forgotten password is reset through an emailed link. The older email
 * sign-in stays as a second way in: one email carries a sign-in link and, when the email template includes it, a 6-digit code.
 *
 * Every emailed link uses the implicit flow: the tokens arrive in the address after `#`, so a link also works when it is opened in
 * another browser or on a phone. HashRouter also uses `#`, so a link returns to the page's root and the page the person was on is
 * restored from RETURN_KEY afterwards. A reset link carries `type=recovery`; it is read before auth-js clears the address.
 *
 * The session is kept in localStorage (persistSession) and its access token is refreshed before it expires (autoRefreshToken),
 * so a person stays signed in across reloads and new tabs until they sign out or Supabase revokes the refresh token.
 */
export const RETURN_KEY = "platypus.server.returnTo"
export const AUTH_STORAGE_KEY = "platypus.server.auth"
/** Set for this tab while a reset link's session waits for its new password, so a reload still shows that screen. */
export const RECOVERY_KEY = "platypus.server.recovery"

export type SignInResult = { ok: true } | { ok: false; problem: string; unconfirmed?: boolean }
export type SignUpResult = { ok: true; confirm: boolean } | { ok: false; problem: string }
/** "ok": a fresh access token; "gone": no session left (sign in again); "offline": Supabase could not be reached, the session is kept. */
export type Refresh = "ok" | "gone" | "offline"

export interface Auth {
  /** Read an emailed link in the address, if any, and the saved session. Throws when Supabase cannot be reached. */
  start(): Promise<{ email: string | null; signedIn: boolean; linkError: string | null; recovery: boolean; policyVersion: string | null }>
  signIn(email: string, password: string): Promise<SignInResult>
  /** Create an account. `acceptance` (the Privacy Policy version and the time its box was ticked) is stored with the account. */
  signUp(email: string, password: string, acceptance: PolicyAcceptance): Promise<SignUpResult>
  /** Store a new acceptance with the signed-in account (after a policy version change). Resolves to a problem, or null when saved. */
  acceptPolicy(acceptance: PolicyAcceptance): Promise<string | null>
  /** Send the confirmation email again. Resolves to a problem, or null when sent. */
  resendConfirmation(email: string): Promise<string | null>
  sendReset(email: string): Promise<string | null>
  /** Save a new password for the signed-in account (after a reset link). */
  setPassword(password: string): Promise<string | null>
  sendEmail(email: string): Promise<string | null>
  verifyCode(email: string, code: string): Promise<string | null>
  /** The current access token, refreshed when needed; null when signed out or when a refresh could not reach Supabase. */
  token(): Promise<string | null>
  refresh(): Promise<Refresh>
  signOut(): Promise<void>
  onSignedOut(listener: () => void): () => void
}

const p = serverCopy.problems
const backHere = () => `${window.location.origin}${window.location.pathname}`
/** Supabase refuses an emailed sign-in for an address with no account when shouldCreateUser is false. */
const noAccount = (error: AuthError) => error.code === "otp_disabled" || error.code === "signup_disabled" || error.code === "user_not_found" || /signups? not allowed/i.test(error.message)
const limited = (error: AuthError) => error.status === 429 || /rate_limit/.test(error.code ?? "")

export function createAuth(config: ServerConfig): Auth {
  // Read before auth-js starts: it removes the tokens from the address once it has the session.
  let recovery = isRecoveryLink(window.location.hash) || recoveryMarked()
  const setRecovery = (on: boolean) => { recovery = on; markRecovery(on) }
  if (recovery) setRecovery(true)
  const client = new AuthClient({
    url: `${config.url}/auth/v1`,
    headers: { apikey: config.publishableKey },
    storageKey: AUTH_STORAGE_KEY,
    flowType: "implicit",
    detectSessionInUrl: true,
    autoRefreshToken: true,
    persistSession: true,
  })
  client.onAuthStateChange(event => { if (event === "PASSWORD_RECOVERY") setRecovery(true) })
  const linkError = readLinkError()
  return {
    async start() {
      const { data, error } = await client.getSession()
      // A refresh that could not reach Supabase keeps the saved session: say so instead of showing the sign-in screen.
      if (!data.session && error && isAuthRetryableFetchError(error)) throw new Error("offline")
      const email = data.session?.user.email ?? null
      if (!data.session) setRecovery(false)
      const accepted = data.session?.user.user_metadata?.privacy_policy_version
      const policyVersion = typeof accepted === "string" ? accepted : null
      return { email, signedIn: Boolean(data.session), linkError: linkError ?? (error ? p.link : null), recovery: Boolean(data.session) && recovery, policyVersion }
    },
    async signIn(email, password) {
      const { error } = await client.signInWithPassword({ email, password })
      if (!error) return { ok: true }
      if (error.code === "email_not_confirmed") return { ok: false, problem: serverCopy.signIn.unconfirmed, unconfirmed: true }
      if (limited(error)) return { ok: false, problem: p.tooMany }
      if (isAuthRetryableFetchError(error)) return { ok: false, problem: p.offline }
      return { ok: false, problem: error.code === "invalid_credentials" || error.status === 400 ? serverCopy.signIn.wrong : p.failed }
    },
    async signUp(email, password, acceptance) {
      rememberPage()
      const { data, error } = await client.signUp({ email, password, options: { emailRedirectTo: backHere(), data: acceptance } })
      if (error) {
        if (error.code === "user_already_exists") return { ok: false, problem: serverCopy.signUp.exists }
        if (error.code === "weak_password") return { ok: false, problem: p.weak }
        if (error.code === "email_address_invalid" || error.code === "validation_failed") return { ok: false, problem: p.badEmail }
        if (limited(error)) return { ok: false, problem: p.tooMany }
        return { ok: false, problem: isAuthRetryableFetchError(error) ? p.offline : p.failed }
      }
      // With "Confirm email" on, Supabase answers an address that already has an account with a user that has no identities.
      if (data.user && !data.session && data.user.identities?.length === 0) return { ok: false, problem: serverCopy.signUp.exists }
      return { ok: true, confirm: !data.session }
    },
    async acceptPolicy(acceptance) {
      const { error } = await client.updateUser({ data: acceptance })
      if (!error) return null
      return isAuthRetryableFetchError(error) ? p.offline : p.failed
    },
    async resendConfirmation(email) {
      rememberPage()
      const { error } = await client.resend({ type: "signup", email, options: { emailRedirectTo: backHere() } })
      return error ? (limited(error) ? p.tooMany : p.send) : null
    },
    async sendReset(email) {
      const { error } = await client.resetPasswordForEmail(email, { redirectTo: backHere() })
      return error ? (limited(error) ? p.tooMany : p.send) : null
    },
    async setPassword(password) {
      const { error } = await client.updateUser({ password })
      if (!error) { setRecovery(false); return null }
      if (error.code === "same_password") return p.same
      if (error.code === "weak_password") return p.weak
      return isAuthRetryableFetchError(error) ? p.offline : p.failed
    },
    async sendEmail(email) {
      rememberPage()
      // The emailed link or code only signs in existing accounts: a new account is created on the sign-up screen, where its
      // owner agrees to the Privacy Policy (src/server/client/consent.ts).
      const { error } = await client.signInWithOtp({ email, options: { emailRedirectTo: backHere(), shouldCreateUser: false } })
      if (!error) return null
      if (limited(error)) return p.tooMany
      return noAccount(error) ? serverCopy.link.noAccount : p.send
    },
    async verifyCode(email, code) {
      const { error } = await client.verifyOtp({ email, token: code, type: "email" })
      return error ? p.code : null
    },
    async token() {
      const { data } = await client.getSession()
      return data.session?.access_token ?? null
    },
    async refresh() {
      const { data, error } = await client.refreshSession()
      if (data.session) return "ok"
      return error && isAuthRetryableFetchError(error) ? "offline" : "gone"
    },
    async signOut() {
      setRecovery(false)
      await client.signOut({ scope: "local" })
    },
    onSignedOut(listener) {
      const { data } = client.onAuthStateChange(event => { if (event === "SIGNED_OUT") listener() })
      return () => data.subscription.unsubscribe()
    },
  }
}

/** A reset link's address: `#access_token=…&type=recovery…`. */
export const isRecoveryLink = (hash: string): boolean => /(^#|&)access_token=/.test(hash) && /(^#|&)type=recovery(&|$)/.test(hash)

function markRecovery(on: boolean) {
  try { if (on) window.sessionStorage.setItem(RECOVERY_KEY, "1"); else window.sessionStorage.removeItem(RECOVERY_KEY) } catch { /* storage unavailable */ }
}
function recoveryMarked(): boolean { try { return window.sessionStorage.getItem(RECOVERY_KEY) === "1" } catch { return false } }

/** Supabase reports an expired or used link in the address (#error=...). Read it before the router sees it. */
function readLinkError(): string | null {
  const hash = window.location.hash
  if (!/^#error=|&error=/.test(hash)) return null
  window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}`)
  return p.link
}

/** The page to return to after an emailed link: the current hash route, unless it is the sign-in screen itself. */
function rememberPage() {
  try { if (window.location.hash.startsWith("#/")) window.localStorage.setItem(RETURN_KEY, window.location.hash) } catch { /* storage unavailable: the app opens at its root */ }
}

/** After signing in, go back to the remembered page once. */
export function restorePage() {
  let to: string | null = null
  try { to = window.localStorage.getItem(RETURN_KEY); window.localStorage.removeItem(RETURN_KEY) } catch { /* storage unavailable */ }
  if (to && to.startsWith("#/") && !window.location.hash.startsWith("#/")) window.location.hash = to
}
