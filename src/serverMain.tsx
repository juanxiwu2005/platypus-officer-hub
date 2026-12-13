import type { ReactNode } from "react"
import { createRoot } from "react-dom/client"
import { AppErrorBoundary } from "./AppErrorBoundary"
import { reloadForNewVersion, stripFreshParam } from "./lib/chunkReload"
import "./styles.css"
import "./styles/dx-00-tokens.css"

/** The error page for server mode: no "Reset demo data", which would clear the sign-in too. */
const ServerBoundary = ({ children }: { children: ReactNode }) => <AppErrorBoundary server>{children}</AppErrorBoundary>

const root = document.getElementById("root")
if (root) {
  stripFreshParam()
  const app = createRoot(root)
  void import("./server/client/boot").then(module => module.boot(app, ServerBoundary)).catch(() => {
    if (!reloadForNewVersion()) app.render(<p role="alert">Platypus could not load. Check the connection, then reload.</p>)
  })
}
