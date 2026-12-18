import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { AppErrorBoundary } from "../AppErrorBoundary"
import { DemoRoot } from "../DemoRoot"
import { setDemoSeed } from "../data/store"
import { setDemoVisitor } from "../lib/api"
import { stripFreshParam } from "../lib/chunkReload"
import { markPublicDemo } from "../server/session"
import { publicDemoSeed } from "./publicSeed"
import { DemoBanner } from "./DemoBanner"
import "../styles.css"
import "../styles/dx-00-tokens.css"
import "../styles/index.css"
import "./demo.css"

/** Mount the public demo: the browser demo, started from the demo club, with the demo's AI header. */
export function boot(visitor: string) {
  markPublicDemo()
  setDemoSeed(publicDemoSeed)
  setDemoVisitor(visitor)
  const root = document.getElementById("root")
  if (!root) return
  stripFreshParam()
  createRoot(root).render(<StrictMode><DemoBanner /><AppErrorBoundary><DemoRoot /></AppErrorBoundary></StrictMode>)
}
