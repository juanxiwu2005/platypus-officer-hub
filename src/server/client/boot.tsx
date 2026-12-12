import { StrictMode, type ComponentType, type ReactNode } from "react"
import type { Root } from "react-dom/client"
import { serverConfig } from "./config"
import { serverCopy } from "./copy"
import { ServerRoot } from "./ServerRoot"
import "../../styles/server-mode.css"

/** Server mode's entry (loaded by src/main.tsx only when VITE_PLATYPUS_SERVER=on). */
export function boot(root: Root, Boundary: ComponentType<{ children: ReactNode }>) {
  const config = serverConfig()
  root.render(
    <StrictMode>
      <Boundary>
        {config ? <ServerRoot config={config} /> : <div className="shell single"><main id="main"><section className="card server-card"><p role="alert">{serverCopy.notConfigured}</p></section></main></div>}
      </Boundary>
    </StrictMode>,
  )
}
