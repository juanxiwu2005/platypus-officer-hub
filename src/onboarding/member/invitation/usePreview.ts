import { useCallback, useEffect, useRef, useState } from "react"
import { useStore } from "../../../data/store"
import { useServerSession } from "../../../server/session"
import { defaultPersonId, mergeChoice, readChoice, writeChoice, type MemberChoice } from "./choice"

/**
 * Shared by the three member screens: who is being previewed (always an officer of the club in this browser) and what has been chosen so far.
 * It never writes to the club's data and never changes the viewer; the visitor's choices wait in sessionStorage until OB-08's Done screen.
 */
export function usePreview(requested: string | null = null) {
  const { state } = useStore()
  // On the server the officer is the signed-in account's own seat; nobody else can be previewed (docs/server-migration/PLAN.md).
  const session = useServerSession()
  const server = session !== null
  const scope = session ? state.memberReadScope ?? state.org.id : undefined
  const personParam = server ? session.test?.ownPersonId ?? state.viewerId : requested
  const [choice, setChoice] = useState<MemberChoice | null>(() => {
    const read = readChoice()
    const stored = read?.scope === scope ? read : null
    return personParam && state.people.some(p => p.id === personParam) && stored?.personId !== personParam ? { v: 1, personId: personParam, scope } : stored
  })
  const [picking, setPicking] = useState(false)
  const selected = state.people.find(p => p.id === (server ? personParam : choice?.personId))
  const fallbackId = !server && !selected ? defaultPersonId(state.people, state.roles) : null
  const person = selected ?? (fallbackId ? state.people.find(p => p.id === fallbackId) : undefined) ?? null
  const role = state.roles.find(r => r.id === person?.roleId) ?? null
  const boss = state.roles.find(r => r.id === role?.reportsToId) ?? null
  // Choices only count for the officer they were made for.
  const stored = person && choice?.personId === person.id && choice.scope === scope ? choice : null
  // A link that names an officer (?person=) wins when it is opened, also when only the address changes (a hash change does not remount this page).
  // After that the picker is free to choose someone else.
  const applied = useRef<string | null>(null)
  useEffect(() => {
    if (!personParam || applied.current === personParam || !state.people.some(p => p.id === personParam)) return
    applied.current = personParam
    const next: MemberChoice = choice?.personId === personParam && choice.scope === scope ? choice : { v: 1, personId: personParam, scope }
    writeChoice(next); setChoice(next)
  }, [choice, personParam, scope, state.people])
  const save = useCallback((patch: Partial<Omit<MemberChoice, "v" | "personId">> = {}) => {
    if (!person) return
    const next = mergeChoice(stored ?? { v: 1, personId: person.id, scope }, patch)
    writeChoice(next); setChoice(next)
  }, [person, scope, stored])
  const choose = useCallback((personId: string) => {
    const next: MemberChoice = { v: 1, personId }
    writeChoice(next); setChoice(next); setPicking(false)
  }, [])
  return { state, person, role, boss, stored, save, choose, picking, setPicking, server }
}
export type Preview = ReturnType<typeof usePreview>
