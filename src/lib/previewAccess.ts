import { BUILD_INFO } from "./buildInfo"

/**
 * A Deploy Preview sits behind Netlify's team login. When that login expires, every file the page asks for comes back as
 * Netlify's sign-in page, so a page's code file "fails to download" although the connection is fine (Preview 24, 2026-12-15).
 * Before the error page blames the connection, a preview build asks for the page itself once more: a refusal (401 or 403) or a
 * redirect (to Netlify's sign-in) means the preview is locked. Production has no team login and never asks.
 */

export const PREVIEW_LOCKED_TEXT = "This preview needs you to sign in to Netlify again."
export const PREVIEW_SIGN_IN_LABEL = "Sign in to Netlify"

/** How long the check may take before the page carries on as if it had not asked. */
export const PREVIEW_PROBE_MS = 5_000

/** A production build (Netlify's CONTEXT at build time). Anything else, including a local build, may be a locked preview. */
export const isProductionBuild = (info: { context: string } = BUILD_INFO): boolean => info.context === "production"

type Probe = (input: string, init: RequestInit) => Promise<Pick<Response, "status" | "type">>

/**
 * True only when this preview's page answers with 401, 403 or a redirect. False on a production build (nothing is asked), when the
 * request fails or times out, and for any other answer, so the caller keeps its usual behavior then.
 */
export async function previewLocked({ info = BUILD_INFO, probe, path }: { info?: { context: string }; probe?: Probe; path?: string } = {}): Promise<boolean> {
  if (isProductionBuild(info)) return false
  try {
    const ask: Probe = probe ?? ((input, init) => fetch(input, init))
    const where = path ?? window.location.pathname
    const signal = typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? AbortSignal.timeout(PREVIEW_PROBE_MS) : undefined
    const answer = await ask(where, { cache: "no-store", redirect: "manual", credentials: "same-origin", ...(signal ? { signal } : {}) })
    return answer.status === 401 || answer.status === 403 || answer.type === "opaqueredirect"
  } catch {
    return false
  }
}
