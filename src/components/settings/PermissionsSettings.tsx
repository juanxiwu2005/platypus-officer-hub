import { Link } from "react-router-dom"
import { useStore } from "../../data/store"
import { bundleDiffers, changesFromRecommended, grantableRoles, isPresidentAs, PERMISSION_BUNDLES, PRESIDENT_ONLY_LABELS, permissionOverrideFor, permissionOverridesOf, recommendedSeats, type PermissionBundle } from "../../data/capabilities"
import type { DemoState, PermissionMap, PermissionSeats, Role } from "../../data/types"
import { SettingsSection } from "./SettingsSection"
import { SETTINGS_TAB_LIST } from "./settingsNav"
import { useSectionSave } from "./useSectionSave"

const tabLabel = (id: string) => SETTINGS_TAB_LIST.find(t => t.id === id)?.label ?? id
const holds = (seats: PermissionSeats, roleId: string) => seats === "everyone" || seats.includes(roleId)

/** "Only the president (Alex Rivera) can change permissions.", for everyone who is not the president. */
function presidentLine(s: DemoState): string {
  const role = s.roles.find(r => r.fn === "president")
  const name = s.people.find(p => p.id === role?.holderId && p.roleId === role?.id)?.name.trim()
  return name ? `Only the president (${name}) can change permissions.` : "Only the president can change permissions."
}

/**
 * Settings › Permissions (DECISIONS §1.1, §5 and §13): each row sets a bundle of rights in one save to the club's permissions map.
 * The president can change every row, and only the president: the save is gated on the president's seat in
 * the reducer (savePermissions), not on a right, so it can never be granted away. The president's column is always on. Other officers
 * see the same matrix read-only, with one line naming who can change it. There are no presets: one line counts the changes from the
 * recommended seats and resets to them (DECISIONS §5a, §11.2).
 */
export default function PermissionsSettings() {
  const { state, trySave } = useStore()
  const president = isPresidentAs(state)
  const overrides = permissionOverridesOf(state)
  const { value, set, status } = useSectionSave<PermissionMap>({ saved: overrides, save: permissions => trySave({ type: "savePermissions", permissions, explicitOverrides: true }) })
  const others = grantableRoles(state), presidentRole = state.roles.find(r => r.fn === "president")
  const canReset = president && Object.keys(overrides).length > 0
  const changes = changesFromRecommended(state)
  const holder = (role: Role) => state.people.find(p => p.id === role.holderId && p.roleId === role.id)?.name.trim().split(" ")[0]
  const toggle = (bundle: PermissionBundle, roleId: string, on: boolean) => set(current => {
    const next = { ...current }
    for (const right of bundle.rights) {
      const seats = current[right] ?? recommendedSeats(state, right)
      if (holds(seats, roleId) === on) continue
      const ids = others.filter(role => role.id === roleId ? on : holds(seats, role.id)).map(role => role.id)
      const override = permissionOverrideFor(state, right, ids)
      if (override === undefined) delete next[right]
      else next[right] = override
    }
    return next
  }, true)

  const head = (role: Role) => <th key={role.id} scope="col" className="pm-col">
    <span className="pm-rn">{role.displayName}</span>
    <span className="pm-rh">{holder(role) ?? "Open"}</span>
  </th>
  const row = (r: PermissionBundle) => <tr key={r.id} data-testid={`capability-${r.id}`}>
    <th scope="row" className="pm-right">
      <span>{r.label}</span>
      {r.where && <div className="pm-links">{r.where.map(tab => <Link key={tab} to={`/settings?tab=${tab}`}>{tabLabel(tab)}</Link>)}</div>}
    </th>
    {presidentRole && <td className="pm-col"><span className="pm-cell"><input type="checkbox" checked disabled aria-label={`${presidentRole.displayName}: ${r.label}. Always allowed`} /></span></td>}
    {others.map(role => {
      const held = r.rights.filter(right => holds(value[right] ?? recommendedSeats(state, right), role.id)).length
      const checked = held === r.rights.length
      const mixed = !checked && held > 0
      const changed = bundleDiffers(state, r, role)
      return <td key={role.id} className="pm-col">
        <label className="pm-cell">
          <input type="checkbox" checked={checked} ref={input => { if (input) input.indeterminate = mixed }}
            aria-checked={mixed ? "mixed" : checked} onChange={e => toggle(r, role.id, mixed || e.target.checked)}
            aria-label={`${role.displayName}: ${r.label}${mixed ? ", some of these" : ""}${changed ? ", changed from recommended" : ""}`} />
          {changed && <span className="pm-dot" aria-hidden="true" />}
        </label>
      </td>
    })}
  </tr>

  return <SettingsSection title="Permissions" testId="permissions-settings" status={president ? status : undefined} readOnly={president ? null : presidentLine(state)}
    intro="Each right belongs to a role, so it passes to whoever holds the role next.">
    <p className="pm-diff" data-testid="permissions-diff">
      {changes ? <><span className="pm-dot" aria-hidden="true" />{changes} {changes === 1 ? "change" : "changes"} from recommended</> : "Matches recommended"}
      {canReset && <><span aria-hidden="true">·</span><button type="button" className="link" data-testid="permissions-reset" onClick={() => set({}, true)}>Reset to recommended</button></>}
    </p>
    <div className="tbl-wrap pm-wrap"><table className="tbl pm-table" data-testid="capability-table">
      <caption className="sr-only">Who can do what, by role</caption>
      <thead><tr><th scope="col" className="pm-right">Who can</th>{presidentRole && head(presidentRole)}{others.map(head)}</tr></thead>
      <tbody>{PERMISSION_BUNDLES.map(row)}</tbody>
    </table></div>
    <div className="pm-fixed" data-testid="president-only">
      <h3 className="st-subhead">Only the president</h3>
      <ul>{PRESIDENT_ONLY_LABELS.map(label => <li key={label}>{label}</li>)}</ul>
    </div>
    <p className="st-note">Every current officer can always change their own preferences.</p>
  </SettingsSection>
}
