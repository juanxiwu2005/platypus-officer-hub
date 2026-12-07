import { createRoot } from "react-dom/client"
import { AppErrorBoundary } from "./AppErrorBoundary"
import { reloadForNewVersion, stripFreshParam } from "./lib/chunkReload"
import "./styles.css"
import "./styles/dx-00-tokens.css"

const root = document.getElementById("root")
if (root) {
  stripFreshParam()
  const app = createRoot(root)
  void import("./server/client/boot").then(module => module.boot(app, AppErrorBoundary)).catch(() => {
    if (!reloadForNewVersion()) app.render(<p role="alert">Platypus could not load. Check the connection, then reload.</p>)
  })
}
