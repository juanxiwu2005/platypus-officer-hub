import { AuthClient } from "@supabase/auth-js"
import type { ServerConfig } from "./config"

/**
 * Email sign-in with Supabase Auth (server migration step 1). One email carries a sign-in link and, when the email template includes
 * it, a 6-digit code. The link uses the implicit flow: the tokens arrive in the address after `#`, so the link also works when it is
 * opened in another browser or on a phone. HashRouter also uses `#`, so the link returns to the page's root and the page the person
 * was on is restored from RETURN_KEY afterwards.
 */
export const RETURN_KEY = "platypus.server.returnTo"
export const AUTH_STORAGE_KEY = "platypus.server.auth"

export interface Auth {
  /** Read a sign-in link in the address, if any, and the saved session. Resolves to the signed-in email, or null. */
  start(): Promise<{ email: string | null; signedIn: boolean; linkError: string | null }>
  sendEmail(email: string): Promise<string | null>
  verifyCode(email: string, code: string): Promise<string | null>
  /** The current access token, refreshed when needed; null when signed out. */
  token(): Promise<string | null>
  signOut(): Promise<void>
  onSignedOut(listener: () => void): () => void
}

export function createAuth(config: ServerConfig): Auth {
  const client = new AuthClient({
    url: `${config.url}/auth/v1`,
    headers: { apikey: config.publishableKey },
    storageKey: AUTH_STORAGE_KEY,
    flowType: "implicit",
    detectSessionInUrl: true,
    autoRefreshToken: true,
    persistSession: true,
  })
  const linkError = readLinkError()
  return {
    async start() {
      const { data, error } = await client.getSession()
      const email = data.session?.user.email ?? null
      return { email, signedIn: Boolean(data.session), linkError: linkError ?? (error ? MESSAGE.link : null) }
    },
    async sendEmail(email) {
      rememberPage()
      const { error } = await client.signInWithOtp({ email, options: { emailRedirectTo: `${window.location.origin}${window.location.pathname}`, shouldCreateUser: true } })
      return error ? (error.status === 429 ? MESSAGE.tooMany : MESSAGE.send) : null
    },
    async verifyCode(email, code) {
      const { error } = await client.verifyOtp({ email, token: code, type: "email" })
      return error ? MESSAGE.code : null
    },
    async token() {
      const { data } = await client.getSession()
      return data.session?.access_token ?? null
    },
    async signOut() {
      await client.signOut({ scope: "local" })
    },
    onSignedOut(listener) {
      const { data } = client.onAuthStateChange(event => { if (event === "SIGNED_OUT") listener() })
      return () => data.subscription.unsubscribe()
    },
  }
}

export const MESSAGE = {
  send: "The email could not be sent. Check the address and try again.",
  tooMany: "Too many emails were sent. Wait a few minutes, then try again.",
  code: "That code did not work. Check the newest email, or send a new one.",
  link: "That sign-in link has expired or was already used. Send a new one.",
}

/** Supabase reports an expired or used link in the address (#error=...). Read it before the router sees it. */
function readLinkError(): string | null {
  const hash = window.location.hash
  if (!/^#error=|&error=/.test(hash)) return null
  window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}`)
  return MESSAGE.link
}

/** The page to return to after the email link: the current hash route, unless it is the sign-in screen itself. */
function rememberPage() {
  try { if (window.location.hash.startsWith("#/")) window.localStorage.setItem(RETURN_KEY, window.location.hash) } catch { /* storage unavailable: the app opens at its root */ }
}

/** After signing in, go back to the remembered page once. */
export function restorePage() {
  let to: string | null = null
  try { to = window.localStorage.getItem(RETURN_KEY); window.localStorage.removeItem(RETURN_KEY) } catch { /* storage unavailable */ }
  if (to && to.startsWith("#/") && !window.location.hash.startsWith("#/")) window.location.hash = to
}
