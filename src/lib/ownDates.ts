import type { DemoState, Node, Person } from "../data/types"
import { isBusinessDay, shiftWork } from "../engine/calendar"

/**
 * My preferences › Schedule (Juanxi 2026-12-12): "If a task is due Friday, when do you want it on your own calendar?"
 * A member picks how many working days early. Only that member's view moves: their own Due, and every reminder the club's
 * timeline sends them (start, before Due, Due day, overdue), which all go out that many working days earlier. The president's
 * Plan, the traffic lights and urgent red keep the club date. Stored in Person.daysEarly; absent is the same day, so nothing moves
 * until a member chooses.
 */
export const EARLY_CHOICES = [0, 1, 2, 3, 5] as const
export const DEFAULT_EARLY_DAYS = 0
export const MAX_EARLY_DAYS = 5

/** Working days early this person wants their own tasks. */
export function earlyDays(person?: Pick<Person, "daysEarly"> | null): number {
  const days = person?.daysEarly
  return typeof days === "number" && Number.isInteger(days) && days >= 0 && days <= MAX_EARLY_DAYS ? days : DEFAULT_EARLY_DAYS
}

/** `date` moved `days` ASU working days earlier; null stays null. */
export const earlier = (date: string | null | undefined, days: number): string | null =>
  !date ? null : days > 0 ? shiftWork(date, -days, isBusinessDay) : date

/** How many working days a task's dates move for its owner. */
export const ownerEarlyDays = (state: Pick<DemoState, "people">, node: Pick<Node, "ownerId">): number =>
  node.ownerId ? earlyDays(state.people.find(p => p.id === node.ownerId)) : 0

/** The Due a viewer sees: their own task moves earlier by their choice; anyone else's keeps the club date. */
export function ownDue(state: Pick<DemoState, "people">, node: Pick<Node, "ownerId">, club: string | null | undefined, viewerId: string): string | null {
  if (!club) return null
  return node.ownerId && node.ownerId === viewerId ? earlier(club, ownerEarlyDays(state, node)) : club
}

/** Plain words for a choice, as the Schedule dropdown shows it. */
export const earlyLabel = (days: number) => days === 0 ? "Same day (Friday)" : `${days} working ${days === 1 ? "day" : "days"} before (${["Thursday", "Wednesday", "Tuesday", "Monday", "the Friday before"][days - 1]})`
