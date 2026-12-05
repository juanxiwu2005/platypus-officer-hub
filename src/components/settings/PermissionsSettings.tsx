import { Fragment } from "react"
import { Link } from "react-router-dom"
import { useStore } from "../../data/store"
import { capabilityRows, changesFromRecommended, grantableRoles, isPresidentAs, PERMISSION_RIGHTS, PRESIDENT_ONLY_LABELS, recommendedSeats, seatsOf, type CapabilityRow, type SettingsViewId } from "../../data/capabilities"
import type { DemoState, PermissionMap, PermissionRight, PermissionSeats, Role } from "../../data/types"
import { SettingsSection } from "./SettingsSection"
import { SETTINGS_TAB_LIST } from "./settingsNav"
import { useSectionSave } from "./useSectionSave"

const tabLabel = (id: string) => SETTINGS_TAB_LIST.find(t => t.id === id)?.label ?? id
const VIEW_LABEL: Record<SettingsViewId, string> = { officers: "New officers" }
const GROUPS = ["Events", "Money", "Ask", "Club setup", "Playbook"] as const
type FullMap = Record<PermissionRight, PermissionSeats>

/** Every right with the seats that hold it now, as the page edits it (a right on its recommended seats is listed too). */
const fullMap = (s: DemoState): FullMap => Object.fromEntries(PERMISSION_RIGHTS.map(right => [right, seatsOf(s, right)])) as FullMap
const recommendedMap = (s: DemoState): FullMap => Object.fromEntries(PERMISSION_RIGHTS.map(right => [right, recommendedSeats(s, right)])) as FullMap
const holds = (seats: PermissionSeats | undefined, roleId: string) => seats === "everyone" || (Array.isArray(seats) && seats.includes(roleId))

/** The seats with one role switched on or off, in the club's role order; every role besides the president's is "everyone". */
function toggled(s: DemoState, seats: PermissionSeats | undefined, roleId: string, on: boolean): PermissionSeats {
  const roles = grantableRoles(s)
  const ids = roles.filter(r => r.id === roleId ? on : holds(seats, r.id)).map(r => r.id)
  return ids.length && ids.length === roles.length ? "everyone" : ids
}

/** "Only the president (Alex Rivera) can change permissions.", for everyone who is not the president. */
function presidentLine(s: DemoState): string {
  const role = s.roles.find(r => r.fn === "president")
  const name = s.people.find(p => p.id === role?.holderId && p.roleId === role?.id)?.name.trim()
  return name ? `Only the president (${name}) can change permissions.` : "Only the president can change permissions."
}

/**
 * Settings › Permissions (Settings redesign, DECISIONS §1.1 and §5; REVIEW §1): a matrix of rights by role, read from and saved to the
 * club's permissions map. The president can change every row, and only the president: the save is gated on the president's seat in
 * the reducer (savePermissions), not on a right, so it can never be granted away. The president's column is always on. Other officers
 * see the same matrix read-only, with one line naming who can change it. There are no presets: one line counts the changes from the
 * recommended seats and resets to them (DECISIONS §5a, §11.2).
 */
export default function PermissionsSettings() {
  const { state, trySave } = useStore()
  const president = isPresidentAs(state)
  const { value, set, status } = useSectionSave<PermissionMap>({ saved: fullMap(state), save: permissions => trySave({ type: "savePermissions", permissions }) })
  const others = grantableRoles(state), presidentRole = state.roles.find(r => r.fn === "president")
  const recommended = recommendedMap(state)
  const changes = changesFromRecommended(state)
  const holder = (role: Role) => state.people.find(p => p.id === role.holderId && p.roleId === role.id)?.name.trim().split(" ")[0]
  const toggle = (right: PermissionRight, roleId: string, on: boolean) => set(v => ({ ...v, [right]: toggled(state, v[right], roleId, on) }), true)

  const head = (role: Role) => <th key={role.id} scope="col" className="pm-col">
    <span className="pm-rn">{role.displayName}</span>
    <span className="pm-rh">{holder(role) ?? "Open"}</span>
  </th>
  const row = (r: CapabilityRow) => <tr key={r.id} data-testid={`capability-${r.id}`}>
    <th scope="row" className="pm-right">
      <span>{r.label}</span>
      {r.where && <Link className="pm-where" to={`/settings?tab=${r.where}${r.view ? `&view=${r.view}` : ""}`}>{tabLabel(r.where)}{r.view && ` › ${VIEW_LABEL[r.view]}`}</Link>}
    </th>
    {presidentRole && <td className="pm-col"><span className="pm-cell"><input type="checkbox" checked disabled aria-label={`${presidentRole.displayName}: ${r.label}. Always allowed`} /></span></td>}
    {others.map(role => {
      const on = holds(value[r.id], role.id), changed = on !== holds(recommended[r.id], role.id)
      return <td key={role.id} className="pm-col">
        <label className="pm-cell">
          <input type="checkbox" checked={on} onChange={e => toggle(r.id, role.id, e.target.checked)} aria-label={`${role.displayName}: ${r.label}${changed ? ", changed from recommended" : ""}`} />
          {changed && <span className="pm-dot" aria-hidden="true" />}
        </label>
      </td>
    })}
  </tr>

  return <SettingsSection title="Permissions" testId="permissions-settings" status={president ? status : undefined} readOnly={president ? null : presidentLine(state)}
    intro="Each right belongs to a role, so it passes to whoever holds the role next.">
    <p className="pm-diff" data-testid="permissions-diff">
      {changes ? <><span className="pm-dot" aria-hidden="true" />{changes} {changes === 1 ? "change" : "changes"} from recommended</> : "Matches recommended"}
      {changes > 0 && president && <><span aria-hidden="true">·</span><button type="button" className="link" data-testid="permissions-reset" onClick={() => set(recommended, true)}>Reset to recommended</button></>}
    </p>
    <div className="tbl-wrap pm-wrap"><table className="tbl pm-table" data-testid="capability-table">
      <caption className="sr-only">Who can do what, by role</caption>
      <thead><tr><th scope="col" className="pm-right">Who can</th>{presidentRole && head(presidentRole)}{others.map(head)}</tr></thead>
      <tbody>{GROUPS.map(group => <Fragment key={group}>
        <tr className="pm-group"><th scope="rowgroup" colSpan={1 + state.roles.length}>{group}</th></tr>
        {capabilityRows(state).filter(r => r.group === group).map(row)}
      </Fragment>)}</tbody>
    </table></div>
    <div className="pm-fixed" data-testid="president-only">
      <h3 className="st-subhead">Only the president</h3>
      <ul>{PRESIDENT_ONLY_LABELS.map(label => <li key={label}>{label}</li>)}</ul>
    </div>
    <p className="st-note">Every current officer can always change their own preferences.</p>
  </SettingsSection>
}
