import type { ReactNode } from "react"
import { render } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { seedDemo } from "../data/seed"
import { StoreProvider, useStore } from "../data/store"
import { RailProvider, useRail } from "../components/rail/RailContext"
import { ensureWorkflowPresetTeams } from "../data/workflowTeamDefaults"
import type { DemoState } from "../data/types"
import { ServerSessionContext, type ServerSession } from "../server/session"

/*
 * Fictional clubs for the Settings role views (Settings overhaul ③B): the seed club as each kind of viewer sees it.
 * Riley is incoming Treasurer, Casey a former Secretary, Lee the advisor; Jordan can be made vice president.
 */
export const base = (viewerId = "alex"): DemoState => ({ ...ensureWorkflowPresetTeams(seedDemo(undefined, "v2")), viewerId })
export const withVicePresident = (s: DemoState): DemoState => ({ ...s, roles: s.roles.map(r => r.id === "r-events" ? { ...r, displayName: "Vice President", fn: "vice_president" } : r) })
export const withIncoming = (s: DemoState): DemoState => ({
  ...s,
  handoffRoles: s.handoffRoles.map(h => h.roleId === "r-fin" ? { ...h, incomingId: "riley" } : h),
  people: [...s.people, { ...s.people.find(p => p.id === "maya")!, id: "riley", name: "Riley Example", email: "riley.example@example.org", incomingFor: "r-fin" }],
})
export const withFormer = (s: DemoState): DemoState => ({ ...s, people: [...s.people, { ...s.people.find(p => p.id === "priya")!, id: "casey", name: "Casey Former", email: "casey.former@example.org", leftOn: "2026-10-20" }] })
export const withAdvisor = (s: DemoState): DemoState => ({
  ...s,
  roles: [...s.roles, { id: "r-adv", displayName: "Faculty advisor", fn: "advisor", holderId: "lee", reportsToId: null, duties: "Advises the officers." }],
  people: [...s.people, { ...s.people.find(p => p.id === "priya")!, id: "lee", name: "Lee Advisor", email: "lee.advisor@example.org", roleId: "r-adv" }],
})

export let current: DemoState
function Probe() { current = useStore().state; return null }
/** The side panel's Details tab, reduced to what People & teams puts there, with its close button (Juanxi, 2026-12-02). */
export function Details() {
  const rail = useRail()
  return <aside aria-label="Details">{rail.detail?.kind === "roles" && <button type="button" onClick={rail.closeDetail}>Close details</button>}{rail.workflowDetail}</aside>
}
/** `server`: render as in server mode, with this session around everything (the side panel included). */
export const show = (state: DemoState, ui: ReactNode, server?: ServerSession) => {
  const tree = <MemoryRouter><StoreProvider initial={state}><RailProvider><Probe />{ui}<Details /></RailProvider></StoreProvider></MemoryRouter>
  return render(server ? <ServerSessionContext.Provider value={server}>{tree}</ServerSessionContext.Provider> : tree)
}
