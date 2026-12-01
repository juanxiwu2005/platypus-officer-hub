/**
 * Every page's code is a separate file that loads when the page first opens. Opening a page fails ("Failed to fetch
 * dynamically imported module", or Safari's "Importing a module script failed") when that file does not arrive:
 *  - a push made a new Netlify deploy with new file names while this tab still runs the old code;
 *  - the browser reused an old copy of the page that names files the deploy no longer has;
 *  - a preview's Netlify sign-in expired, so every file comes back as a sign-in page;
 *  - the phone's connection dropped for a moment.
 * A fresh load of the page (a new address, so no cached copy can answer) fixes the first three, and a second try covers a
 * short network drop, so the app does that by itself, at most twice in a minute; after that it explains what happened.
 */

/** True for the browser errors that mean a page's code file could not be loaded (Chrome, Firefox, Safari, Vite's CSS preload). */
export function isChunkLoadError(error: unknown): boolean {
  const text = error instanceof Error ? `${error.name} ${error.message}` : typeof error === "string" ? error : ""
  return /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS|ChunkLoadError/i.test(text)
}

const KEY = "platypus.reloadedForNewVersion"
/** The query parameter a fresh load adds; removed again as soon as the app starts (stripFreshParam). */
export const FRESH_PARAM = "fresh"
/** Automatic fresh loads allowed in one window, so a file that is really missing cannot cause a reload loop. */
export const MAX_AUTO_RELOADS = 2
export const RELOAD_WINDOW_MS = 60_000

/** The same page with a new `fresh` value before the hash, so neither the browser nor a cache can answer with an old copy. */
export function freshUrl(href: string, now = Date.now()): string {
  const url = new URL(href)
  url.searchParams.set(FRESH_PARAM, String(now))
  return url.href
}

/** Load the page fresh (replacing this history entry, so Back does not return to the error). */
export const loadFresh = (now = Date.now(), go = (href: string) => window.location.replace(href)) => go(freshUrl(window.location.href, now))

/**
 * Load the page fresh by itself after a failed file. Returns false (and does nothing) after MAX_AUTO_RELOADS in
 * RELOAD_WINDOW_MS, or when session storage is unavailable: the error page then shows. Saved as "since:count".
 */
export function reloadForNewVersion(now = Date.now(), go?: (href: string) => void): boolean {
  try {
    const [since, count] = (window.sessionStorage.getItem(KEY) ?? "").split(":").map(Number)
    const old = since > 0 && now - since < RELOAD_WINDOW_MS
    if (old && count >= MAX_AUTO_RELOADS) return false
    window.sessionStorage.setItem(KEY, old ? `${since}:${count + 1}` : `${now}:1`)
  } catch {
    return false
  }
  loadFresh(now, go)
  return true
}

/** On start: drop the `fresh` parameter from the address bar again (the hash route is kept). */
export function stripFreshParam(): void {
  const url = new URL(window.location.href)
  if (url.searchParams.has(FRESH_PARAM)) {
    url.searchParams.delete(FRESH_PARAM)
    window.history.replaceState(window.history.state, "", url.href)
  }
}

/** A short, readable line for the error page: the error's own message only, never saved data. */
export function errorLine(error: unknown): string {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
  return text.replace(/\s+/g, " ").trim().slice(0, 300)
}
