import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { AppErrorBoundary } from "./AppErrorBoundary"
import { DemoRoot } from "./DemoRoot"
import { stripFreshParam } from "./lib/chunkReload"
import "./styles.css"
import "./styles/dx-00-tokens.css"
import "./styles/index.css"

// Mount the demo from the eager entry, including its browser storage initialization.
const root = document.getElementById("root")
if (root) {
  stripFreshParam()
  createRoot(root).render(<StrictMode><AppErrorBoundary><DemoRoot /></AppErrorBoundary></StrictMode>)
}

export { AppErrorBoundary as ErrorBoundary, clearSavedDemo } from "./AppErrorBoundary"
