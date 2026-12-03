import type { DemoState } from "../data/types"
import { dutiesOf } from "../data/structure"
import { fmtLong } from "../lib/dates"

/** The role a person's card names, and how they hold it: now, from a date (incoming), or until a date (former). */
export function roleStatus(state: Pick<DemoState, "people" | "roles" | "archivedRoles" | "handoff">, personId: string): { title: string; line: string; status: "current" | "incoming" | "former" } | null {
  const person = state.people.find(p => p.id === personId)
  if (!person) return null
  const roleId = person.incomingFor ?? person.roleId
  const name = state.roles.find(r => r.id === roleId)?.displayName ?? state.archivedRoles?.find(r => r.id === roleId)?.displayName
  if (!name) return null
  if (person.incomingFor) {
    // An incoming officer takes over when the handoff season ends; a handoff of one role has no end date to show.
    const from = state.handoff?.roleIds.includes(roleId) ? state.handoff.to : null
    return { title: name, line: `Incoming ${name}${from ? ` · from ${fmtLong(from)}` : ""}`, status: "incoming" }
  }
  if (person.leftOn) return { title: name, line: `Former ${name} · until ${fmtLong(person.leftOn)}`, status: "former" }
  return { title: name, line: name, status: "current" }
}

/**
 * What a member's role is, in the club's own words: who it reports to and its duties. Everyone sees the same text the president set.
 * An incoming officer's card says from when; a former officer's says until when, without the duties they no longer have.
 */
export function RoleCard({ state, personId }: { state: DemoState; personId: string }) {
  const status = roleStatus(state, personId)
  const person = state.people.find(p => p.id === personId)
  if (!status || !person) return null
  const role = state.roles.find(r => r.id === (person.incomingFor ?? person.roleId))
  const boss = role && state.roles.find(r => r.id === role.reportsToId)
  return <section className="role-card" data-testid="role-card" data-status={status.status} aria-label="Your role">
    <p><b>{status.line}</b>{boss && status.status !== "former" ? ` · reports to ${boss.displayName}` : ""}</p>
    {role && status.status !== "former" && <p className="small muted">{dutiesOf(role)}</p>}
  </section>
}
