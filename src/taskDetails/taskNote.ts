import type { Node } from "../data/types"

/** What a task made with the New task form (or the Ask task form) used to get as its "why" when nobody wrote one. */
export const TASK_FILLER_WHY = "Supports our club's plan."
/** The New task form's optional Notes field (Juanxi, 2026-12-12); kept as the task's instructions. */
export const TASK_NOTES_MAX = 500

/**
 * Whether Task Details has a line of its own to show under the title (Juanxi, 2026-12-12). A task with no notes, no
 * known school step and only the filler "why" (or none) would just repeat its title or say "Supports our club's plan.",
 * so Details leaves the line out and the edit box starts empty.
 */
export function hasOwnDescription(node: Pick<Node, "instructions" | "stepKey" | "why">): boolean {
  if (node.instructions?.trim() || node.stepKey) return true
  const why = (node.why ?? "").trim()
  return !!why && why !== TASK_FILLER_WHY
}
