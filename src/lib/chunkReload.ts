/**
 * Every push to a branch makes a new Netlify deploy with new file names for each page's code. A tab opened before the push
 * still asks for the old files, which are gone, so opening a page it has not loaded yet fails ("Failed to fetch dynamically
 * imported module") and the error page appears. A reload fetches the new version, so the app does that once by itself.
 */

/** True for the browser errors that mean a page's code file could not be loaded (Chrome, Firefox, Safari, Vite's CSS preload). */
export function isChunkLoadError(error: unknown): boolean {
  const text = error instanceof Error ? `${error.name} ${error.message}` : typeof error === "string" ? error : ""
  return /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS|ChunkLoadError/i.test(text)
}

const KEY = "platypus.reloadedForNewVersion"
/** At most one automatic reload in this window, so a file that is really missing cannot cause a reload loop. */
export const RELOAD_WINDOW_MS = 30_000

/**
 * Reload once for a new version. Returns false (and does nothing) when the tab already reloaded for this reason in the last
 * 30 seconds, or when session storage is unavailable: the error page then shows as before.
 */
export function reloadOnceForNewVersion(now = Date.now(), reload: () => void = () => window.location.reload()): boolean {
  try {
    const last = Number(window.sessionStorage.getItem(KEY))
    if (Number.isFinite(last) && last > 0 && now - last < RELOAD_WINDOW_MS) return false
    window.sessionStorage.setItem(KEY, String(now))
  } catch {
    return false
  }
  reload()
  return true
}

/** A short, readable line for the error page: the error's own message only, never saved data. */
export function errorLine(error: unknown): string {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
  return text.replace(/\s+/g, " ").trim().slice(0, 300)
}
