import type { Action } from "../data/store"
import { defaultReminderRules } from "../reminders/timing"
import type { DemoState, Person } from "../data/types"

export const isAccountSetupAcceptance = (action: Action): boolean =>
  action.type === "saveProfile" && action.fieldsOnly === true && action.acceptedPolicyVersion !== undefined

export function cleanSetupPerson(person: Person): Person {
  const { accountEmail: _address, accountSetup: _setup, reminderEmailConsent: _consent, ...draft } = person
  void _address; void _setup; void _consent
  return { ...draft, freeSlots: [], weeklyAvailabilityHistory: [], availabilityOverrides: {}, setupCompletedOn: null }
}

/** Only the authenticated account may supply its confirmed directory address. */
export function syncVerifiedAccountEmail(state: DemoState, personId: string, verifiedEmail: string | null | undefined): DemoState {
  if (verifiedEmail === undefined) return state
  const email = verifiedEmail?.trim() || undefined
  const person = state.people.find(item => item.id === personId)
  if (!person || person.leftOn || (person.accountEmail === email && (person.setupCompletedOn || person.accountSetup || !email))) return state
  return { ...state, people: state.people.map(item => item.id === personId ? {
    ...item, accountEmail: email, ...(!item.setupCompletedOn && email ? { accountSetup: item.accountSetup ?? "member" } : {}),
  } : item) }
}

export function beginFounderAccountSetup(state: DemoState, personId: string): DemoState {
  return {
    ...state,
    org: { ...state.org, settings: { ...state.org.settings, reminderRules: defaultReminderRules(3) } },
    people: state.people.map(person => person.id === personId ? { ...person, accountSetup: "founder" } : person),
  }
}
