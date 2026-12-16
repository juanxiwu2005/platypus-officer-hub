import { Component, type ErrorInfo, type ReactNode } from "react"
import { errorLine, isChunkLoadError, loadFresh, reloadForNewVersion } from "./lib/chunkReload"
import { isProductionBuild, PREVIEW_LOCKED_TEXT, PREVIEW_SIGN_IN_LABEL, previewLocked } from "./lib/previewAccess"
import { serverBuild } from "./server/session"

/**
 * Clear the saved demo without going through the store: when the saved state is the thing that
 * breaks rendering, no action can run. Every key this app writes starts with "platypus.".
 */
export function clearSavedDemo(): void {
  try {
    const keys = Object.keys(window.localStorage).filter(k => k.startsWith("platypus."))
    for (const k of keys) window.localStorage.removeItem(k)
  } catch {
    /* storage unavailable: a reload is all we can offer */
  }
}

/** Shown instead of "Your club's data is safe" while this tab still has changes on their way to the server. */
const UNSAVED_TEXT = "Some changes are not saved yet. Wait for \"Saved\", then reload."

/** Open the home page: a broken page's own route would only fail again. */
const openHome = () => { window.location.hash = "#/"; window.location.reload() }

interface BoundaryProps {
  children: ReactNode
  server?: boolean
  /** True while this tab has changes the server has not confirmed yet: no automatic reload, and no "safe on the server". */
  unsaved?: () => boolean
  /**
   * Mounted inside the signed-in workspace (src/server/client/Workspace.tsx), so the club's sync, its unsaved-changes guard and
   * the save line stay alive around the error page; the page then follows saving and drops the unsaved note once it is done.
   */
  inner?: boolean
}

interface BoundaryState { failed: boolean; reloading: boolean; checking: boolean; locked: boolean; unsaved: boolean; detail: string; files: boolean }

/**
 * Without this, one render error is a white page, and damaged saved data makes every reload a
 * white page again. A participant would simply be stuck, so the reset here bypasses the store.
 */
export class AppErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { failed: false, reloading: false, checking: false, locked: false, unsaved: false, detail: "", files: false }
  private watch: ReturnType<typeof setInterval> | null = null
  private mounted = false
  static getDerivedStateFromError(error: unknown) { return { failed: true, detail: errorLine(error), files: isChunkLoadError(error) } }
  componentDidMount() { this.mounted = true }
  componentWillUnmount() {
    this.mounted = false
    if (this.watch !== null) clearInterval(this.watch)
  }
  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error("Platypus stopped:", error, info.componentStack)
    const unsaved = this.props.unsaved?.() === true
    if (unsaved) {
      this.setState({ unsaved: true })
      if (this.props.inner && this.watch === null) this.watch = setInterval(() => {
        if (this.props.unsaved?.() === true) return
        if (this.watch !== null) clearInterval(this.watch)
        this.watch = null
        if (this.mounted) this.setState({ unsaved: false })
      }, 1_000)
    }
    if (!isChunkLoadError(error)) return
    // A page's code file did not arrive (a newer deploy, an old cached page, an expired preview sign-in or a dropped
    // connection; see src/lib/chunkReload.ts): load the page fresh by itself instead of failing, at most twice a minute.
    // Never while changes are still on their way: a reload would drop them.
    if (isProductionBuild()) {
      if (!unsaved && reloadForNewVersion()) this.setState({ reloading: true })
      return
    }
    // A preview first checks whether Netlify's team login lapsed (src/lib/previewAccess.ts): a reload would only meet the
    // sign-in again, and the connection is not the problem.
    this.setState({ checking: true })
    void previewLocked().then(locked => {
      if (!this.mounted) return
      if (locked) this.setState({ checking: false, locked: true })
      else this.setState({ checking: false, reloading: !unsaved && reloadForNewVersion() })
    })
  }
  render() {
    if (!this.state.failed) return this.props.children
    if (this.state.reloading || this.state.checking) return <div className="shell single"><main id="main"><p className="small muted" role="status">Loading the latest version…</p></main></div>
    const page = typeof window !== "undefined" ? window.location.hash.replace(/^#/, "") || "/" : "/"
    // The server version keeps the club on the server: nothing to reset in this browser, so no demo wording (2026-12-12).
    // serverMain passes `server`; the build flag covers a boundary mounted without it.
    const server = this.props.server || serverBuild()
    const unsaved = this.state.unsaved
    const safe = unsaved ? UNSAVED_TEXT : "Your club's data is safe on the server."
    const home = server ? <button type="button" className="btn" onClick={openHome}>Open the home page</button> : null
    return (
      // .shell.single: .shell is a two-column grid for the nav, and there is no nav here.
      <div className="shell single">
        <main id="main">
          <section className="card" data-testid="app-error">
            <header><h1>Platypus could not {this.state.files ? "load" : "open"} this page</h1></header>
            {this.state.files
              ? this.state.locked
                // A preview whose Netlify team login lapsed: a fresh load leads to Netlify's sign-in page.
                ? <><p className="small" role="alert">{PREVIEW_LOCKED_TEXT}{unsaved ? ` ${UNSAVED_TEXT}` : ""}</p>
                  <div className="action-row"><button type="button" className="btn btn-primary" onClick={() => loadFresh()}>{PREVIEW_SIGN_IN_LABEL}</button></div></>
                : <><p className="small" role="alert">{server
                  ? `The page's files did not download. ${safe} Check the connection.`
                  : `The page's files did not download; your saved demo is fine. ${unsaved ? `${UNSAVED_TEXT} ` : ""}Check the connection. On a preview, Netlify may ask you to sign in again.`}</p>
                  <div className="action-row"><button type="button" className="btn btn-primary" onClick={() => loadFresh()}>Load the latest version</button>{home}</div></>
              : server
                // Server mode: the club's data is on the server, and clearing "platypus." keys would also sign the person out.
                ? <><p className="small" role="alert">Something on this page went wrong. {safe} Reload first. If it keeps failing, share the Details below when you ask for help.</p>
                  <div className="action-row"><button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>Reload</button>{home}</div></>
                : <><p className="small" role="alert">Something in the demo went wrong. Reload first. If reloading keeps failing, the saved demo data is damaged — reset it to start again from the example club.</p>
                  <div className="action-row">
                    <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>Reload</button>
                    <button type="button" className="btn" data-testid="error-reset" onClick={() => { clearSavedDemo(); window.location.reload() }}>Reset demo data</button>
                  </div></>}
            {/* What to send when asking for help: the page and the error's own message, nothing from the saved data. */}
            <details className="small" data-testid="error-detail"><summary>Details</summary><p className="muted">Page: {page}</p><p className="muted">{this.state.detail}</p></details>
          </section>
        </main>
      </div>
    )
  }
}
