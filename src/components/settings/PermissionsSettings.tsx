import { useStore } from "../../data/store"
import { capabilityRows } from "../../data/capabilities"
import { SettingsSection } from "./SettingsSection"

/*
 * Settings › Permissions (Settings overhaul ①B): the generated "Who can do what" and the event creators by role.
 * Placeholder from the integration step; the wave 2 role-views agent owns and finishes this file.
 */
export default function PermissionsSettings() {
  const { state } = useStore()
  return <SettingsSection title="Permissions" testId="permissions-settings">
    <table className="table"><tbody>{capabilityRows(state).map(r => <tr key={r.id}><th scope="row">{r.label}</th><td>{r.who.join(", ")}</td></tr>)}</tbody></table>
  </SettingsSection>
}
