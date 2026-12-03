import { Link } from "react-router-dom"
import { useStore } from "../../data/store"
import { capabilityRows, eventCreatorRoleIdsOf, eventCreatorsOf, LEAD_FUNCTIONS } from "../../data/capabilities"
import type { OrgSettings, RoleFunction } from "../../data/types"
import { Info } from "../ui"
import { OptionCards, SettingsSection } from "./SettingsSection"
import { SETTINGS_TAB_LIST } from "./settingsNav"
import { useManagedBy } from "./ManagedBy"
import { useSectionSave } from "./useSectionSave"

type Creators = NonNullable<OrgSettings["eventCreators"]>
type Choice = { eventCreators: Creators; eventCreatorRoleIds: string[] }

/** The three event-creator choices. "Change" covers the date, name and headcount, and cancel, archive and delete (S0). */
export const EVENT_CREATOR_OPTIONS: readonly { value: Creators; label: string; testId: string }[] = [
  { value: "leads", label: "President and VP", testId: "event-creators-leads" },
  { value: "chosen", label: "President, VP and roles I choose", testId: "event-creators-chosen" },
  { value: "everyone", label: "Every officer", testId: "event-creators-everyone" },
]
export const EVENT_CREATORS_LEGEND = "Who can create, change, cancel and delete events"
const tabLabel = (id: string) => SETTINGS_TAB_LIST.find(t => t.id === id)?.label ?? id

/**
 * Settings › Permissions (Settings overhaul ①B): "Who can do what", generated from the same capability table the reducers use,
 * and who can create and change events, chosen by role so the right follows the seat through a handoff (Q8).
 * Everyone can read it; the president and VP change it (`club.edit`).
 */
export default function PermissionsSettings() {
  const { state, trySave } = useStore()
  const readOnly = useManagedBy("club.edit")
  const saved: Choice = { eventCreators: eventCreatorsOf(state), eventCreatorRoleIds: eventCreatorRoleIdsOf(state) }
  const { value, set, status } = useSectionSave<Choice>({ saved, save: rules => trySave({ type: "saveClubRules", rules }) })
  const choosable = state.roles.filter(r => !LEAD_FUNCTIONS.includes(r.fn as RoleFunction))
  const holder = (holderId: string | null) => state.people.find(p => p.id === holderId)?.name.trim() || "Open position"
  const toggle = (roleId: string, on: boolean) => set(v => ({ ...v, eventCreatorRoleIds: on ? [...new Set([...v.eventCreatorRoleIds, roleId])] : v.eventCreatorRoleIds.filter(id => id !== roleId) }), true)

  return <SettingsSection title="Permissions" testId="permissions-settings" status={status} readOnly={readOnly}>
    <h3>Who can do what</h3>
    <div className="tbl-wrap pm-wrap"><table className="tbl pm-table" data-testid="capability-table">
      <thead><tr><th scope="col">What</th><th scope="col">Who</th><th scope="col"><span className="sr-only">Where it is set</span></th></tr></thead>
      <tbody>{capabilityRows(state).map(r => <tr key={r.id} data-testid={`capability-${r.id}`}>
        <th scope="row">{r.label}</th>
        <td>{r.who.join(", ")}</td>
        {/* A link, not a button: it must keep working while the section is read-only. */}
        <td>{r.where !== "permissions" && <Link to={`/settings?tab=${r.where}`}>{tabLabel(r.where)}</Link>}</td>
      </tr>)}</tbody>
    </table></div>
    <h3>Events <Info label="About event rights">Choosing a role gives the right to whoever holds it, also after a handoff. The president and VP can always create and change events.</Info></h3>
    <OptionCards legend={EVENT_CREATORS_LEGEND} name="event-creators" value={value.eventCreators} options={EVENT_CREATOR_OPTIONS} onChange={eventCreators => set(v => ({ ...v, eventCreators }), true)} testId="event-creators" />
    {value.eventCreators === "chosen" && <fieldset className="pm-roles" data-testid="event-creator-roles">
      <legend className="small muted">Roles that can create and change events</legend>
      {choosable.length
        ? choosable.map(r => <label key={r.id} className="check-label"><input type="checkbox" checked={value.eventCreatorRoleIds.includes(r.id)} onChange={e => toggle(r.id, e.target.checked)} />{r.displayName} <span className="muted">· {holder(r.holderId)}</span></label>)
        : <p className="small muted">The club has no other roles yet.</p>}
    </fieldset>}
  </SettingsSection>
}
