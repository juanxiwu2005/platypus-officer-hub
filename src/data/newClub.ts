import { seedDemo } from "./seed"
import { blankPerson, slug, withoutPlaceholderContacts } from "./structure"
import type { DemoState, Person } from "./types"

/**
 * What a real club (server mode) starts from, kept apart from the browser demo's sample club (src/data/seed.ts), which still uses the
 * sample's ids, school and made-up contacts on purpose. Juanxi, 2026-12-12: a new club must not carry the sample club's internal ids,
 * its school name "ASU Tempe", or its example.org emails, 555 phone numbers and 9999 ASU IDs.
 */

/** A new club's own id, never the sample club's "dfs". */
export const newClubId = () => `club-${crypto.randomUUID()}`

/** The club record's identity made its own: a fresh id and no school until one is set (none is asked during setup yet). */
export function withOwnClubIdentity(state: DemoState): DemoState {
  return { ...state, org: { ...state.org, id: newClubId(), school: "" } }
}

/**
 * The people of a new club as they will be stored: every sample contact detail blank (an officer who has not joined has no email or
 * phone; their sign-in email fills the email when they join).
 */
export const newClubPeople = (people: Person[]): Person[] => withoutPlaceholderContacts(people)

/**
 * What the founder's setup starts from before the club exists: the standard roles with only the founding member, whose name is left
 * for them to type. No sample officer and none of the sample club's work is copied into a real club (Settings redesign §11.5): every
 * other seat is open until the president names someone. The roles, the founder and the club get fresh ids, and the founder starts
 * with an empty profile: no sample email, phone, ASU ID, interests or free times.
 */
export function freshClubStart(today: string): DemoState {
  const s = seedDemo(today, "v2")
  const president = s.people.find(p => p.id === s.viewerId)
  if (!president) return s
  const { activity: _activity, cheers: _cheers, learning: _learning, playbook: _playbook, handoffHistory: _history, reminderRuntime: _reminders, taskAccessGrants: _access, ...rest } = s
  void _activity; void _cheers; void _learning; void _playbook; void _history; void _reminders; void _access
  const roleIds = new Map(s.roles.map(r => [r.id, `r-${slug(r.displayName)}-${crypto.randomUUID().slice(0, 8)}`]))
  const founderId = `p-${crypto.randomUUID()}`
  const founderRole = roleIds.get(president.roleId) ?? president.roleId
  const roles = s.roles.map(r => ({
    ...r, id: roleIds.get(r.id)!, reportsToId: r.reportsToId ? roleIds.get(r.reportsToId) ?? null : null,
    holderId: r.holderId === president.id ? founderId : null,
  }))
  const org = withOwnClubIdentity(s).org
  return {
    ...rest,
    viewerId: founderId,
    org: { ...org, workspace: { calendarUrl: "", messaging: "email", driveLink: "", planningNotes: "", files: [] } },
    roles,
    people: [blankPerson(founderId, founderRole, "")],
    // The same records completeSetup starts empty (src/data/settings.ts): they belong to the sample club's people.
    events: [], nodes: [], nudges: [], contributions: [], contacts: [], organizations: [], interactions: [], funding: [], handoff: null, handoffRoles: [],
    roleTerms: [], archivedRoles: [], feedback: [], changeSets: [], extensionRequests: [], notifications: [], silenceCases: [], protocolLog: [], officerGrants: [],
  }
}
