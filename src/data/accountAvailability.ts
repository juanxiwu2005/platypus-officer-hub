import type { Action } from "./store"
import type { Person } from "./types"

export function allowsSetupAction(person: Person, action: Action): boolean {
  if (!person.accountSetup || person.leftOn) return false
  if (action.type === "saveClubRules") return person.accountSetup === "founder"
    && Object.keys(action.rules ?? {}).every(key => key === "reminderMode" || key === "reminderRules")
  if (action.type === "saveAvailability") return action.personId === person.id
  return action.type === "saveProfile" && action.personId === person.id && action.fieldsOnly === true
    && Object.keys(action.patch ?? {}).every(key => action.acceptedPolicyVersion !== undefined
      ? key === "name" || key === "remindAt" || key === "channels"
      : key === "freeSlots" || key === "weeklyAvailabilityHistory")
}

export const hasAccountAvailability = (person: Person): boolean =>
  person.freeSlots.length > 0 || Object.values(person.availabilityOverrides ?? {}).includes(true)
