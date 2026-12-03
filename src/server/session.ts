import { createContext, useContext, type ReactNode } from "react"

/**
 * Present only when the app runs on the server (server migration step 1, docs/server-migration/PLAN.md). Kept tiny because the entry
 * bundle loads it: everything else of server mode is in the src/server/client chunk. `menu` replaces the Demo menu in the top bar.
 */
export interface ServerSession {
  email: string | null
  menu: ReactNode
  /** Shown in the "Viewing as" slot under the top bar instead of the demo's line (test-mode member switching). */
  banner?: ReactNode
}

export const ServerSessionContext = createContext<ServerSession | null>(null)
export const useServerSession = (): ServerSession | null => useContext(ServerSessionContext)

/** Whether this build runs on the server: VITE_PLATYPUS_SERVER=on, set per Netlify deploy context. */
export const serverBuild = (): boolean => (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_PLATYPUS_SERVER === "on"
