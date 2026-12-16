import { useState } from "react"
import type { Person, Role } from "../../data/types"
import { allEmails, directoryEmail, holderOf } from "../../data/roleEdits"
import { useServerSession } from "../../server/session"
import { ADVISOR_GROUP, NOT_IN_TEAM } from "../../engine/teamOrgChart"

export interface RoleTeamTag { name: string; tone: number }

/** Choose a role from its contact details to open its editor in Details. */
export function RolesTable({ roles, people, teamOf, selected, onSelect }: {
  roles: Role[]; people: Person[]; teamOf: (roleId: string) => RoleTeamTag | null
  selected: string | null; onSelect: (roleId: string) => void
}) {
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "failed">("idle")
  const hosted = useServerSession() !== null
  const emails = allEmails(roles, people, hosted)
  const copy = async () => {
    try { await navigator.clipboard.writeText(emails); setCopyStatus("copied") }
    catch { setCopyStatus("failed") }
  }
  return <section className="rt-directory" aria-labelledby="rt-directory-heading" data-testid="officer-directory">
    <div className="rt-directory-head action-row">
      <h3 id="rt-directory-heading">Officer directory</h3>
      {emails && <button type="button" className="btn small" onClick={copy}>{copyStatus === "copied" ? "Emails copied" : "Copy all emails"}</button>}
    </div>
    {copyStatus === "failed" && <p role="status" className="small muted">Could not copy emails. Try again.</p>}
    <table className="tbl rt-directory-table" aria-labelledby="rt-directory-heading" role="table">
      <thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">Title</th><th role="columnheader" scope="col">Officer</th><th role="columnheader" scope="col">Team</th><th role="columnheader" scope="col">Email</th><th role="columnheader" scope="col">Phone</th></tr></thead>
      <tbody role="rowgroup">{roles.map(role => {
        const person = holderOf(people, role), team = teamOf(role.id)
        return <tr key={role.id} role="row" className={selected === role.id ? "is-selected" : undefined}>
          <td role="cell"><button type="button" className="rt-directory-open" aria-pressed={selected === role.id} onClick={() => onSelect(role.id)}>{role.displayName.trim() || "Untitled role"}</button>{role.fn === "vice_president" && <span className="rt-designation">Vice president</span>}</td>
          <td role="cell"><span className="rt-directory-label" aria-hidden="true">Officer</span><span>{person?.name || "Open position"}</span></td>
          <td role="cell"><span className="rt-directory-label" aria-hidden="true">Team</span><span className={team ? `rt-tag wfx-tone-${team.tone}` : "rt-tag is-none"}>{team?.name ?? (role.fn === "advisor" ? ADVISOR_GROUP : NOT_IN_TEAM)}</span></td>
          <td role="cell"><span className="rt-directory-label" aria-hidden="true">Email</span><span>{directoryEmail(person, hosted) || "—"}</span></td>
          <td role="cell"><span className="rt-directory-label" aria-hidden="true">Phone</span><span>{person?.phone || "—"}</span></td>
        </tr>
      })}</tbody>
    </table>
  </section>
}
