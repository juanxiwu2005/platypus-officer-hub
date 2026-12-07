import type { DemoState } from "../data/types"
import { computeSchedule } from "./schedule"

/** Shared tasks display their saved dates even when another member's scheduling inputs are private. */
export function scheduleForDisplay(state: DemoState) {
  const schedule = computeSchedule(state)
  if (!state.memberSnapshot) return schedule
  for (const node of state.nodes) {
    const plan = schedule.nodes[node.id]
    if (!plan || node.latestStart === null || node.clubDeadline === null) continue
    const showReasons = node.ownerId === state.viewerId
      && node.latestStart === plan.latestStart && node.clubDeadline === plan.club && node.officialDeadline === plan.official
    schedule.nodes[node.id] = {
      ...plan,
      official: node.officialDeadline,
      club: node.clubDeadline,
      latestStart: node.latestStart,
      ...(showReasons ? {} : { explain: { official: node.officialDeadline ? plan.explain.official : null, club: "Saved club deadline.", latestStart: "Saved start date." } }),
    }
  }
  return schedule
}
