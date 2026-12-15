import type { ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { AppErrorBoundary } from "./AppErrorBoundary"
import { loadFresh, reloadForNewVersion, stripFreshParam } from "./lib/chunkReload"
import { isProductionBuild, PREVIEW_LOCKED_TEXT, PREVIEW_SIGN_IN_LABEL, previewLocked } from "./lib/previewAccess"
import "./styles.css"
import "./styles/dx-00-tokens.css"

/** The error page for server mode: no "Reset demo data", which would clear the sign-in too. */
const ServerBoundary = ({ children }: { children: ReactNode }) => <AppErrorBoundary server>{children}</AppErrorBoundary>

/**
 * The signed-in app's own code did not load. A preview whose Netlify team login lapsed says so and leads to Netlify's sign-in
 * (src/lib/previewAccess.ts); otherwise the page loads fresh by itself, at most twice a minute, and then offers a button.
 */
async function bootFailed(app: Root) {
  if (!isProductionBuild() && await previewLocked()) {
    app.render(<p role="alert">{PREVIEW_LOCKED_TEXT} <button type="button" className="btn btn-primary" onClick={() => loadFresh()}>{PREVIEW_SIGN_IN_LABEL}</button></p>)
    return
  }
  if (!reloadForNewVersion()) {
    app.render(<p role="alert">Platypus could not load. Check the connection, then reload. <button type="button" className="btn btn-primary" onClick={() => loadFresh()}>Reload</button></p>)
  }
}

const root = document.getElementById("root")
if (root) {
  stripFreshParam()
  const app = createRoot(root)
  void import("./server/client/boot").then(module => module.boot(app, ServerBoundary)).catch(() => bootFailed(app))
}
