import type { DemoState } from "./types"
import { isLead, isPresidentAs } from "./capabilities"

/*
 * Thin wrappers kept so older imports keep working. The rules live in capabilities.ts (`can`, `blockedReason`), which reducers,
 * the interface and the AI context share.
 */
export { isOfficer, officers } from "./capabilities"

/** The president or vice president, as the current viewer (who must hold that role now as a current officer). */
export const canLead = (s: DemoState) => isLead(s)

/** The president may report a status on behalf of any assigned officer. */
export const isPresident = (s: DemoState, personId = s.viewerId) => isPresidentAs(s, personId)
