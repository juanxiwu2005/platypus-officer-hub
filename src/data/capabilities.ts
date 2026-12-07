import type { DemoState, OrgSettings, PermissionMap, PermissionRight, PermissionSeats, Person, Role, RoleFunction } from "./types"
import { DEFAULT_EVENT_CREATORS } from "./settingsDefaults"

/*
 * Who can do what (Settings overhaul ①B/②B, Juanxi 2026-12-02; Settings redesign, docs/settings-redesign/DECISIONS.md §1.1 and §5,
 * REVIEW.md §1). One table for reducers, the interface and the AI context. Rights follow the seat: a person has the rights of the role
 * they hold now, while they are a current officer. The club's map (`org.settings.permissions`) says which roles hold each grantable
 * right; `can`, the "Who can" words and lists, and the Managed by line are all read from it, so the rules exist in one place.
 * Three things are not in the map: the president-only rights, changing the map itself (the president's seat, checked in the reducer
 * without `can`, so it can never be granted away) and an officer's own preferences.
 * This module imports only types and the import-free settingsDefaults.ts, so every other data module can use it without an import cycle.
 */

export type Capability = PermissionRight | "events.change" | "roles.setFunction" | "playbook.settings" | "profile.editOwn"

/** The Settings tabs of the overhaul (plan, "Tabs"). A capability row links to the tab where it is done or decided. */
export type SettingsTabId = "start" | "club" | "people" | "onboarding" | "reminders" | "permissions" | "workflow" | "playbook" | "me"

type View = Pick<DemoState, "people" | "roles">
type SeatPerson = Pick<Person, "id" | "roleId" | "leftOn" | "incomingFor">
type SeatRole = Pick<Role, "id" | "holderId" | "fn">
/** The minimum role and person fields needed to authorize a read. */
export interface SeatView<R extends SeatRole = SeatRole> { people: SeatPerson[]; roles: R[] }

/** A current officer: not someone who has handed their role over (`leftOn`), and not a new person still waiting to take one (`incomingFor`). */
export const isOfficer = (p: Pick<Person, "leftOn" | "incomingFor">) => !p.leftOn && !p.incomingFor
/** Current officers only: the people officer lists, pickers, validation and the AI work with. Former officers stay in `people` for history. */
export const officers = (s: Pick<DemoState, "people">) => s.people.filter(isOfficer)

/** The role a person holds now: their own role, held by them, while they are a current officer. An unknown id holds nothing. */
export function heldRole<R extends SeatRole>(s: SeatView<R>, personId: string): R | undefined {
  const person = s.people.find(p => p.id === personId)
  if (!person || !isOfficer(person)) return undefined
  const role = s.roles.find(r => r.id === person.roleId)
  return role?.holderId === person.id ? role : undefined
}

/** The functions that lead the club: the president and the vice president. */
export const LEAD_FUNCTIONS: readonly RoleFunction[] = ["president", "vice_president"]
/** Functions that carry rights of their own. Moving a role into or out of one is `roles.setFunction` (the president only). */
export const PRIVILEGED_FUNCTIONS: readonly RoleFunction[] = ["president", "vice_president", "finance"]

/** Whether this person (by default the viewer) holds the president or vice-president role now. */
export const isLead = (s: View & Partial<Pick<DemoState, "viewerId">>, personId = s.viewerId ?? ""): boolean => LEAD_FUNCTIONS.includes(heldRole(s, personId)?.fn as RoleFunction)
/** Whether this person (by default the viewer) holds the president role now. */
export const isPresidentAs = (s: SeatView & Partial<Pick<DemoState, "viewerId">>, personId = s.viewerId ?? ""): boolean => heldRole(s, personId)?.fn === "president"

/** Who may create and change events when the club has not chosen (the president and VP). Defined with the other defaults. */
export { DEFAULT_EVENT_CREATORS }
/** Before the Settings redesign: who could create events. Read only to fill the permissions map once (withPermissionMap). */
export const eventCreatorsOf = (s: Pick<DemoState, "org">): NonNullable<OrgSettings["eventCreators"]> => s.org.settings.eventCreators ?? DEFAULT_EVENT_CREATORS
/** Before the Settings redesign: the roles chosen to create and change events (used when `eventCreators` is "chosen"). */
export const eventCreatorRoleIdsOf = (s: Pick<DemoState, "org">): string[] => s.org.settings.eventCreatorRoleIds ?? []

/**
 * Chosen event creators were stored as people (`eventCreatorIds`) before the overhaul. When saved data loads without the role list,
 * it is filled once from the roles those people hold now; former and incoming officers are dropped. `eventCreatorIds` is kept as it
 * was (export and rollback) and is no longer read. Returns the same object when there is nothing to fill.
 */
export function withEventCreatorRoles(s: DemoState): DemoState {
  const settings = s.org?.settings
  if (!settings || settings.eventCreatorRoleIds !== undefined || settings.eventCreatorIds === undefined || !Array.isArray(s.people) || !Array.isArray(s.roles)) return s
  const ids = Array.isArray(settings.eventCreatorIds) ? settings.eventCreatorIds : []
  const eventCreatorRoleIds = [...new Set(ids.flatMap(id => { const role = typeof id === "string" ? heldRole(s, id) : undefined; return role ? [role.id] : [] }))]
  return { ...s, org: { ...s.org, settings: { ...settings, eventCreatorRoleIds } } }
}

/* ───────────── The permissions map (DECISIONS §5, REVIEW §1) ───────────── */

/** The grantable rights stored on the club, and checked by the browser and server reducers. */
export const PERMISSION_RIGHTS: readonly PermissionRight[] = ["events.create", "events.editSteps", "budget.edit", "funding.advance", "changes.approve", "club.edit", "roles.edit", "invite", "workflow.edit", "reminders.edit", "onboarding.edit", "playbook.manage", "reports.review"]
export interface PermissionBundle {
  id: string
  module: string
  label: string
  rights: readonly PermissionRight[]
  where?: readonly SettingsTabId[]
}
export const PERMISSION_BUNDLES: readonly PermissionBundle[] = [
  { id: "events", module: "Events", label: "Create, edit, cancel or delete events, and edit tasks and budgets", rights: ["events.create", "events.editSteps", "budget.edit"] },
  { id: "funding", module: "Funding", label: "Advance funding requests from an event budget", rights: ["funding.advance"] },
  { id: "workflow", module: "Event workflows and reminders", label: "Edit workflow templates and reminder rules, and send reminders", rights: ["workflow.edit", "reminders.edit"], where: ["workflow", "reminders"] },
  { id: "club", module: "Club settings", label: "Manage the profile, teams, roles, officer directory, invites and onboarding", rights: ["club.edit", "roles.edit", "invite", "onboarding.edit"], where: ["club", "people", "onboarding"] },
  { id: "playbook", module: "Playbook", label: "Manage club answers and tips, and review reports", rights: ["playbook.manage", "reports.review"], where: ["playbook"] },
  { id: "ask", module: "Ask", label: "Approve suggested changes", rights: ["changes.approve"] },
]

export const PERMISSION_RIGHT_LABELS: Readonly<Record<PermissionRight, string>> = {
  "events.create": "Create, edit, cancel or delete events",
  "events.editSteps": "Edit tasks in an event's flow",
  "budget.edit": "Edit event budgets",
  "funding.advance": "Advance funding requests",
  "changes.approve": "Approve changes Ask suggests",
  "club.edit": "Edit club profile",
  "roles.edit": "Edit people and teams",
  "invite": "Access officer invitation links",
  "workflow.edit": "Edit event workflow templates",
  "reminders.edit": "Edit reminder rules and send reminders",
  "onboarding.edit": "Edit onboarding",
  "playbook.manage": "Manage club answers and tips",
  "reports.review": "Review reports",
}

const isRight = (value: unknown): value is PermissionRight => (PERMISSION_RIGHTS as readonly unknown[]).includes(value)
/** Rights only the president's seat holds. They are not in the map and cannot be given to anyone, the VP included (DECISIONS §11.10). */
export const PRESIDENT_ONLY: readonly Capability[] = ["roles.setFunction", "playbook.settings"]

/**
 * The recommended seats, by role function, so a club that never changed a right keeps today's rules as its roles change:
 * "leads" is the president and VP, "finance" adds the finance roles, "everyone" is every current officer.
 */
const RECOMMENDED: Record<PermissionRight, "leads" | "finance" | "everyone"> = {
  "events.create": "leads", "events.editSteps": "leads", "budget.edit": "leads", "funding.advance": "finance", "changes.approve": "leads",
  "club.edit": "leads", "roles.edit": "leads", "invite": "leads", "workflow.edit": "leads", "reminders.edit": "leads", "onboarding.edit": "leads",
  "playbook.manage": "leads", "reports.review": "leads",
}
const isPresidentRole = (r: Role) => r.fn === "president"
/** The roles besides the president's, in the club's order: the only seats a right can be given to or taken from. */
export const grantableRoles = (s: Pick<DemoState, "roles">): Role[] => s.roles.filter(r => !isPresidentRole(r))

/** The recommended seats for a right in this club: role ids (never the president's, which always holds it), or "everyone". */
export function recommendedSeats(s: Pick<DemoState, "roles">, right: PermissionRight): PermissionSeats {
  const rec = RECOMMENDED[right]
  if (rec === "everyone") return "everyone"
  const fns: RoleFunction[] = rec === "finance" ? ["vice_president", "finance"] : ["vice_president"]
  return grantableRoles(s).filter(r => fns.includes(r.fn)).map(r => r.id)
}

/** The Playbook's managers as saved before the redesign (Settings › Playbook); a missing or unknown value means the president and VP. */
const playbookManagers = (s: DemoState): "president" | "lead" | "officers" => {
  const who = (s.playbook as { settings?: { managers?: unknown } } | undefined)?.settings?.managers
  return who === "president" || who === "officers" ? who : "lead"
}

/**
 * The map that older saved data means: who could create events (`eventCreators`, with the chosen roles) and who managed the
 * Playbook's club rules (`playbook.settings.managers`). Every other right had one fixed rule, which is its recommended seats.
 * "chosen" keeps the president and VP, as before, and adds the chosen roles that still exist.
 */
export function legacyPermissions(state: DemoState): PermissionMap {
  const s = withEventCreatorRoles(state)
  const map: PermissionMap = {}
  const mode = eventCreatorsOf(s)
  if (mode === "everyone") map["events.create"] = "everyone"
  if (mode === "chosen") {
    const chosen = new Set([...(recommendedSeats(s, "events.create") as string[]), ...eventCreatorRoleIdsOf(s)])
    map["events.create"] = grantableRoles(s).filter(r => chosen.has(r.id)).map(r => r.id)
  }
  const managers = playbookManagers(s)
  if (managers === "president") map["playbook.manage"] = []
  if (managers === "officers") map["playbook.manage"] = "everyone"
  return map
}

/**
 * Saved data from before the redesign has no permissions map. Fill it once, on load (browser) and before the server runs actions,
 * from the older fields (legacyPermissions), so the club keeps exactly the same effective rights. The older fields are kept as they
 * were (export and rollback) and are no longer read. Returns the same object when the map is already there or nothing differs
 * from recommended.
 */
export function withPermissionMap(s: DemoState): DemoState {
  const settings = s?.org?.settings
  if (!settings || settings.permissions !== undefined || !Array.isArray(s.people) || !Array.isArray(s.roles)) return s
  // A club whose older fields mean the recommended seats needs no map: it reads as recommended without one, and stays unchanged.
  const permissions = legacyPermissions(s)
  return Object.keys(permissions).length ? { ...s, org: { ...s.org, settings: { ...settings, permissions } } } : s
}

/** The club's map as stored, or what its older fields mean when it has none yet (an in-memory state that was never loaded). */
const permissionMapOf = (s: DemoState): PermissionMap => {
  const stored = s.org.settings.permissions
  return stored && typeof stored === "object" && !Array.isArray(stored) ? stored : legacyPermissions(s)
}

/**
 * Who holds a right now: "everyone", or the ids of the roles besides the president's, in the club's order. A value edited by hand is read
 * safely: unknown and president role ids are dropped, and anything that is neither a list nor "everyone" means the recommended seats.
 */
export function seatsOf(s: DemoState, right: PermissionRight): PermissionSeats {
  const value: unknown = permissionMapOf(s)[right]
  if (value === "everyone") return "everyone"
  if (!Array.isArray(value)) return recommendedSeats(s, right)
  return grantableRoles(s).filter(r => value.includes(r.id)).map(r => r.id)
}
/** The explicit grants to edit, omitting malformed rights and role IDs that no longer exist. */
export function permissionOverridesOf(s: DemoState): PermissionMap {
  const stored = permissionMapOf(s)
  return Object.fromEntries(PERMISSION_RIGHTS.flatMap(right => {
    const value = stored[right]
    if (value === "everyone" || Array.isArray(value)) return [[right, seatsOf(s, right)]]
    return []
  }))
}

/** Whether this role holds the right: the president's role always does. */
export const roleHolds = (s: DemoState, right: PermissionRight, role: Role): boolean => {
  return isPresidentRole(role) || seatHolds(seatsOf(s, right), role)
}
/** The roles holding a right, with "everyone" spelled out as every role: the president first, then the VP, then the others in the club's order. */
const RANK: Partial<Record<RoleFunction, number>> = { president: 0, vice_president: 1 }
const holderRoles = (s: DemoState, right: PermissionRight): Role[] =>
  s.roles.filter(r => roleHolds(s, right, r)).map((r, i) => ({ r, i })).sort((a, b) => (RANK[a.r.fn] ?? 2) - (RANK[b.r.fn] ?? 2) || a.i - b.i).map(x => x.r)

/** The right a capability reads: changing events goes with creating them; president-only rights and own preferences have none. */
export const rightOf = (capability: Capability): PermissionRight | null =>
  capability === "events.change" ? "events.create" : isRight(capability) ? capability : null

/** Same seats, whatever their order: "everyone" equals a list of every role besides the president's. */
const sameSeats = (s: DemoState, a: PermissionSeats, b: PermissionSeats): boolean => {
  const set = (x: PermissionSeats) => new Set(x === "everyone" ? grantableRoles(s).map(r => r.id) : x)
  const x = set(a), y = set(b)
  return x.size === y.size && [...x].every(id => y.has(id))
}
const seatHolds = (seats: PermissionSeats, role: Role) => seats === "everyone" || seats.includes(role.id)
export const bundleDiffers = (s: DemoState, bundle: PermissionBundle, role: Role): boolean =>
  bundle.rights.some(right => roleHolds(s, right, role) !== seatHolds(recommendedSeats(s, right), role))

/** Count each changed bundle once per role. The president's column always has every right. */
export const changesFromRecommended = (s: DemoState): number =>
  PERMISSION_BUNDLES.reduce((n, bundle) => n + grantableRoles(s).filter(role => bundleDiffers(s, bundle, role)).length, 0)

/** A changed grant follows the recommendation when its seats match. Otherwise a full column selects every officer. */
export function permissionOverrideFor(s: DemoState, right: PermissionRight, ids: string[]): PermissionSeats | undefined {
  if (sameSeats(s, ids, recommendedSeats(s, right))) return undefined
  return ids.length && ids.length === grantableRoles(s).length ? "everyone" : ids
}

/** The most role ids one right may list (a club has at most this many roles; structure.ts MAX_ROLES is 30). */
const MAX_SEATS = 60
/**
 * A permissions map as it would be saved, or null when it is not one: only known rights, each "everyone" or a list of this club's role
 * ids. The president's role is dropped, and a right set to its recommended seats is left out. A list naming every other role
 * otherwise becomes "everyone". An explicit override snapshot keeps its chosen grant policy even when it matches today's seats.
 */
export function cleanPermissionMap(s: DemoState, raw: unknown, explicitOverrides = false): PermissionMap | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const map: PermissionMap = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!isRight(key)) return null
    if (value === "everyone") {
      if (explicitOverrides || recommendedSeats(s, key) !== "everyone") map[key] = "everyone"
    } else if (Array.isArray(value) && value.length <= MAX_SEATS && value.every(id => typeof id === "string" && s.roles.some(r => r.id === id))) {
      const ids = grantableRoles(s).filter(r => value.includes(r.id)).map(r => r.id)
      const seats = explicitOverrides ? ids : permissionOverrideFor(s, key, ids)
      if (seats !== undefined) map[key] = seats
    } else return null
  }
  return map
}

/** May this person (by default the viewer) do this? */
export function can(s: DemoState, capability: Capability, personId: string = s.viewerId): boolean {
  const role = heldRole(s, personId)
  const officer = s.people.some(p => p.id === personId && isOfficer(p))
  if (!officer) return false
  if (capability === "profile.editOwn") return true
  if (PRESIDENT_ONLY.includes(capability)) return role?.fn === "president"
  const right = rightOf(capability)
  if (!right) return false
  // "everyone" reaches every current officer, even one whose role record is out of step.
  return seatsOf(s, right) === "everyone" || (!!role && roleHolds(s, right, role))
}

/** Words for a list: "a", "a and b", "a, b and c". */
const list = (names: string[]) => names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`
/** Who can, in words, for a blocked line: "the president and vice president", "the president", "the president, vice president and Treasurer". */
export function whoCan(s: DemoState, capability: Capability): string {
  if (capability === "profile.editOwn") return "current officers"
  const right = rightOf(capability)
  if (!right) return "the president"
  if (seatsOf(s, right) === "everyone") return "current officers"
  const others = holderRoles(s, right).filter(r => !isPresidentRole(r)).map(r => r.fn === "vice_president" ? "vice president" : r.displayName.trim()).filter(Boolean)
  return list(["the president", ...others])
}
/** Whether a right is held by exactly its recommended seats (for wording that names the usual rule). */
export const isRecommended = (s: DemoState, right: PermissionRight): boolean => sameSeats(s, seatsOf(s, right), recommendedSeats(s, right))

const VERB: Record<Capability, string> = {
  "club.edit": "change the club's details",
  "roles.edit": "change roles and the officer directory",
  "roles.setFunction": "make a role president, vice president or finance, or change it back",
  "workflow.edit": "change workflows and teams",
  "reminders.edit": "change reminder rules or send reminders",
  "onboarding.edit": "change onboarding",
  "events.create": "create events",
  "events.change": "change, cancel or delete events",
  "events.editSteps": "change an event's steps",
  "funding.advance": "move funding forward",
  "budget.edit": "change budgets",
  "changes.approve": "approve changes Ask suggests",
  "playbook.manage": "manage club rules in the Playbook",
  "playbook.settings": "change Playbook settings",
  "reports.review": "review reported answers",
  "invite": "see the officer invite link",
  "profile.editOwn": "change preferences",
}

/** A short sentence naming who can, for a control the viewer cannot use; null when the viewer may. */
export function blockedReason(s: DemoState, capability: Capability): string | null {
  if (can(s, capability)) return null
  // Someone who has handed over or not yet taken a role reads everything but changes nothing.
  if (s.people.some(p => p.id === s.viewerId && !isOfficer(p))) return `Only current officers can ${VERB[capability]}.`
  return `Only ${whoCan(s, capability)} can ${VERB[capability]}.`
}

/** The roles that hold a capability, for the Managed by line: the president's role for president-only rights; none for "everyone" or own preferences. */
export function managingRoles(s: DemoState, capability: Capability): Role[] {
  if (PRESIDENT_ONLY.includes(capability)) return s.roles.filter(isPresidentRole)
  const right = rightOf(capability)
  if (!right || seatsOf(s, right) === "everyone") return []
  return holderRoles(s, right)
}

/** What only the president does, listed under the matrix. Changing permissions is one of them and is not a right (DECISIONS §1.1). */
export const PRESIDENT_ONLY_LABELS: readonly string[] = ["Designate vice presidents in People & teams", "Change Playbook settings", "Change permissions"]

/**
 * What the asker may do, for Ask's context (REVIEW §1): every capability with true or false, from `can`. It names rights only, so it
 * carries nothing the asker could not already see in Settings › Permissions.
 */
export const youCan = (s: DemoState, personId: string = s.viewerId): Record<Capability, boolean> =>
  Object.fromEntries((Object.keys(VERB) as Capability[]).map(c => [c, can(s, c, personId)])) as Record<Capability, boolean>
