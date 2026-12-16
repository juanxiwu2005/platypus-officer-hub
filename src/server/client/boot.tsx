import { StrictMode, type ComponentType, type ReactNode } from "react"
import type { Root } from "react-dom/client"
import { createAuth } from "./auth"
import { serverConfig } from "./config"
import { serverCopy } from "./copy"
import { ServerRoot } from "./ServerRoot"
import "../../styles/server-mode.css"

/** Server mode's entry (loaded by src/main.tsx only when VITE_PLATYPUS_SERVER=on). */
export function boot(root: Root, Boundary: ComponentType<{ children: ReactNode }>) {
  const config = serverConfig()
  // The client owns storage, refresh timers and the auth callback URL for this page.
  const auth = config ? createAuth(config) : null
  root.render(
    <StrictMode>
      <Boundary>
        {auth ? <ServerRoot auth={auth} /> : <div className="shell single"><main id="main"><section className="card server-card"><p role="alert">{serverCopy.notConfigured}</p></section></main></div>}
      </Boundary>
    </StrictMode>,
  )
}
