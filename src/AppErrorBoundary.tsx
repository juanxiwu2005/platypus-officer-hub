import { Component, type ErrorInfo, type ReactNode } from "react"
import { errorLine, isChunkLoadError, loadFresh, reloadForNewVersion } from "./lib/chunkReload"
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

/**
 * Without this, one render error is a white page, and damaged saved data makes every reload a
 * white page again. A participant would simply be stuck, so the reset here bypasses the store.
 */
export class AppErrorBoundary extends Component<{ children: ReactNode; server?: boolean }, { failed: boolean; reloading: boolean; detail: string; files: boolean }> {
  state = { failed: false, reloading: false, detail: "", files: false }
  static getDerivedStateFromError(error: unknown) { return { failed: true, detail: errorLine(error), files: isChunkLoadError(error) } }
  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error("Platypus stopped:", error, info.componentStack)
    // A page's code file did not arrive (a newer deploy, an old cached page, an expired preview sign-in or a dropped
    // connection; see src/lib/chunkReload.ts): load the page fresh by itself instead of failing, at most twice a minute.
    if (isChunkLoadError(error) && reloadForNewVersion()) this.setState({ reloading: true })
  }
  render() {
    if (!this.state.failed) return this.props.children
    if (this.state.reloading) return <div className="shell single"><main id="main"><p className="small muted" role="status">Loading the latest version…</p></main></div>
    const page = typeof window !== "undefined" ? window.location.hash.replace(/^#/, "") || "/" : "/"
    // The server version keeps the club on the server: nothing to reset in this browser, so no demo wording (2026-12-12).
    // serverMain passes `server`; the build flag covers a boundary mounted without it.
    const server = this.props.server || serverBuild()
    return (
      // .shell.single: .shell is a two-column grid for the nav, and there is no nav here.
      <div className="shell single">
        <main id="main">
          <section className="card" role="alert" data-testid="app-error">
            <header><h2>Platypus could not {this.state.files ? "load" : "open"} this page</h2></header>
            {this.state.files
              ? <><p className="small">{server
                ? "The page's files did not download. Your club's data is safe on the server. Check the connection."
                : "The page's files did not download; your saved demo is fine. Check the connection. On a preview, Netlify may ask you to sign in again."}</p>
                <div className="action-row"><button type="button" className="btn btn-primary" onClick={() => loadFresh()}>Load the latest version</button></div></>
              : server
                // Server mode: the club's data is on the server, and clearing "platypus." keys would also sign the person out.
                ? <><p className="small">Something on this page went wrong. Your club's data is safe on the server. Reload first. If it keeps failing, share the Details below when you ask for help.</p>
                  <div className="action-row"><button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>Reload</button></div></>
                : <><p className="small">Something in the demo went wrong. Reload first. If reloading keeps failing, the saved demo data is damaged — reset it to start again from the example club.</p>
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
