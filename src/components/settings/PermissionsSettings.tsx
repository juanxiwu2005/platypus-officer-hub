import { useEffect, useId, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { Link } from "react-router-dom"
import { SAVE_MESSAGES, useStore } from "../../data/store"
import { can, grantableRoles, isPresidentAs, PERMISSION_BUNDLES, PERMISSION_RIGHT_LABELS, permissionOverrideFor, permissionOverridesOf, recommendedSeats, type PermissionBundle } from "../../data/capabilities"
import type { DemoState, PermissionMap, PermissionRight, PermissionSeats, Role } from "../../data/types"
import { isolateDialog, trapTabKey } from "../../lib/focus"
import { playbookSettings } from "../../data/playbook"
import { managerWho, playbookDispatch } from "../playbook/shared"
import { Switch } from "../ui/Switch"
import { SaveLine, SettingsGroup, SettingsSection } from "./SettingsSection"
import { SETTINGS_TAB_LIST } from "./settingsNav"
import { useSectionSave, type SaveState } from "./useSectionSave"
import "../workflowLibrary/workflowLibrary.css"

const tabLabel = (id: string) => SETTINGS_TAB_LIST.find(t => t.id === id)?.label ?? id
const holds = (seats: PermissionSeats, roleId: string) => seats === "everyone" || seats.includes(roleId)

function presidentLine(s: DemoState): string {
  const role = s.roles.find(r => r.fn === "president")
  const name = s.people.find(p => p.id === role?.holderId && p.roleId === role?.id)?.name.trim()
  return name ? `Only the president (${name}) can change permissions.` : "Only the president can change permissions."
}

export default function PermissionsSettings() {
  const { state, confirmSave } = useStore()
  const president = isPresidentAs(state)
  const overrides = permissionOverridesOf(state)
  const { value, set, status } = useSectionSave<PermissionMap>({ saved: overrides, save: permissions => confirmSave({ type: "savePermissions", permissions, explicitOverrides: true }) })
  const [review, setReview] = useState<{ bundle: PermissionBundle; roleId: string } | null>(null)
  const others = grantableRoles(state), presidentRole = state.roles.find(r => r.fn === "president")
  const canReset = president && Object.keys(overrides).length > 0
  const holder = (role: Role) => state.people.find(p => p.id === role.holderId && p.roleId === role.id)?.name.trim()
  const grants = (bundle: PermissionBundle, roleId: string) => bundle.rights.filter(right => holds(value[right] ?? recommendedSeats(state, right), roleId))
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
    <span className="pm-rh">{holder(role) || "Open"}</span>
    {role.fn === "president" && <span className="pm-seat">Always allowed</span>}
    {role.fn === "vice_president" && <span className="pm-seat">Vice president</span>}
  </th>
  const row = (r: PermissionBundle) => <tr key={r.id} data-testid={`capability-${r.id}`}>
    <th scope="row" className="pm-right">
      <strong>{r.module}</strong>
      <span className="pm-description">{r.label}</span>
      {r.where && <div className="pm-links">{r.where.map(tab => <Link key={tab} to={`/settings?tab=${tab}`}>{tabLabel(tab)}</Link>)}</div>}
      {(r.id === "events" || r.id === "funding") && <div className="pm-links"><Link to="/events">Open Events</Link></div>}
    </th>
    {presidentRole && <td className="pm-col"><span className="pm-cell"><input type="checkbox" checked disabled aria-label={`${presidentRole.displayName}: ${r.module}. Always allowed`} /></span></td>}
    {others.map(role => {
      const held = grants(r, role.id).length, checked = held === r.rights.length
      const existing = !checked && held > 0
      const label = `${role.displayName}: ${r.module}`
      const inspect = () => setReview({ bundle: r, roleId: role.id })
      return <td key={role.id} className="pm-col">
        <label className="pm-cell">
          <input type="checkbox" checked={checked} aria-label={label} onChange={e => existing ? inspect() : toggle(r, role.id, e.target.checked)} />
        </label>
        {existing && (president ? <button type="button" className="link pm-review" aria-label={`Review existing grants for ${label}`} onClick={inspect}>Review existing grants</button>
          : <span className="pm-review">Existing grants</span>)}
      </td>
    })}
  </tr>

  const reviewedRole = review && president ? others.find(role => role.id === review.roleId) : undefined
  return <SettingsSection title="Permissions" testId="permissions-settings" status={president ? status : undefined}
    readOnly={president ? null : presidentLine(state)}>
    {canReset && <div className="pm-actions"><button type="button" className="link" data-testid="permissions-reset" onClick={() => set({}, true)}>Reset to recommended</button></div>}
    <div className="tbl-wrap pm-wrap"><table className="tbl pm-table" data-testid="capability-table">
      <caption className="sr-only">Who can do what, by role</caption>
      <thead><tr><th scope="col" className="pm-right">Module</th>{presidentRole && head(presidentRole)}{others.map(head)}</tr></thead>
      <tbody>{PERMISSION_BUNDLES.map(row)}</tbody>
    </table></div>
    <PlaybookTipsPermission />
    {president && <p className="st-note" data-testid="president-only">Only the president can change permissions, designate vice presidents or change Playbook settings.</p>}
    {review && reviewedRole && <ExistingGrants role={reviewedRole} bundle={review.bundle} rights={grants(review.bundle, review.roleId)}
      onClose={() => setReview(null)} onChange={on => { toggle(review.bundle, review.roleId, on); setReview(null) }} />}
  </SettingsSection>
}

function PlaybookTipsPermission() {
  const { state, tryDispatch, saveProblem } = useStore()
  const { ownTips } = playbookSettings(state)
  const id = useId()
  const [status, setStatus] = useState<SaveState>({ kind: "idle" })
  const apply = (value: boolean, previous: boolean, undoing = false) => {
    if (tryDispatch(playbookDispatch({ kind: "setSettings", ownTips: value }))) {
      setStatus(undoing ? { kind: "idle" } : { kind: "saved", undo: () => apply(previous, value, true) })
      return
    }
    const problem = saveProblem()
    setStatus(problem
      ? { kind: "failed", message: problem === "other-tab" ? SAVE_MESSAGES.otherTab : SAVE_MESSAGES.storage, retry: () => apply(value, previous, undoing) }
      : { kind: "refused", message: "Only the president can change Playbook permissions." })
  }
  return <SettingsGroup title={<span id={id}>Playbook tips</span>} className="st-open-group">
    <fieldset className="st-body" disabled={!can(state, "playbook.settings")} aria-labelledby={id}>
      <Switch label="Officers can edit their own tips" hint={<>Off: only {managerWho(state)} can edit tips.</>}
        checked={ownTips} onChange={value => apply(value, ownTips)} testId="playbook-own-tips" />
      <SaveLine status={status} />
    </fieldset>
  </SettingsGroup>
}

function ExistingGrants({ role, bundle, rights, onClose, onChange }: {
  role: Role; bundle: PermissionBundle; rights: PermissionRight[]; onClose: () => void; onChange: (on: boolean) => void
}) {
  const id = useId(), dialog = useRef<HTMLDivElement>(null), cancel = useRef<HTMLButtonElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const element = dialog.current
    if (!element) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const restore = isolateDialog(element)
    cancel.current?.focus()
    const keys = (event: KeyboardEvent) => {
      trapTabKey(event, element)
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close.current() }
    }
    document.addEventListener("keydown", keys, true)
    return () => { document.removeEventListener("keydown", keys, true); restore(); opener?.focus() }
  }, [])
  return createPortal(<div className="wfl-dialog-backdrop" onClick={event => { if (event.target === event.currentTarget) onClose() }}>
    <div className="wfl-dialog card form-stack" ref={dialog} role="dialog" aria-modal="true" aria-labelledby={id}>
      <h3 id={id}>{role.displayName} · {bundle.module}</h3>
      <p>Existing grants</p>
      <ul>{rights.map(right => <li key={right}>{PERMISSION_RIGHT_LABELS[right]}</li>)}</ul>
      <div className="action-row wfl-dialog-actions">
        <button type="button" className="btn btn-primary" onClick={() => onChange(true)}>Grant full set</button>
        <button type="button" className="btn" onClick={() => onChange(false)}>Remove existing grants</button>
        <button type="button" className="btn" ref={cancel} onClick={onClose}>Cancel</button>
      </div>
    </div>
  </div>, document.body)
}
