import type { ReactNode } from "react"
import { Navigate, useLocation } from "react-router-dom"
import { useStore } from "../../data/store"
import type { ClubSync } from "./sync"

const founderRoutes = new Set(["/welcome/founder/invite", "/welcome/founder/ready"])
const memberRoutes = new Set(["/welcome/member/invitation", "/welcome/member/reminders", "/welcome/member/done"])

export function AccountSetupGate({ sync, children }: { sync: Pick<ClubSync, "ownPersonId" | "actingAs">; children: ReactNode }) {
  const { state } = useStore()
  const { pathname } = useLocation()
  const me = !sync.actingAs && state.people.find(person => person.id === sync.ownPersonId)
  if (me && me.accountSetup === "founder" && !founderRoutes.has(pathname)) {
    return <Navigate to={pathname === "/welcome/founder/team" ? "/welcome/founder/invite" : "/welcome/founder/ready"} replace />
  }
  if (me && me.accountSetup === "member" && !memberRoutes.has(pathname)) return <Navigate to="/welcome/member/invitation" replace />
  return children
}
