import { createHash } from "node:crypto"
import type { DemoState } from "../data/types"

/** Private delivery receipts live with the versioned club write until they expire or the club reaches the cap. */
type MutationReceipt = { id: string; userId: string; hash: string; at: number; refused: number[] }
type StoredClubState = DemoState & { actionReceipts?: MutationReceipt[] }

const RECEIPT_TTL_MS = 24 * 60 * 60 * 1000
const MAX_RECEIPTS = 512

export function mutationHash(atomic: boolean, actorId: string, actions: readonly unknown[]): string {
  return createHash("sha256").update(JSON.stringify([atomic, actorId, actions])).digest("hex")
}

export function mutationReceipt(state: StoredClubState, id: string, userId: string, now: number): MutationReceipt | undefined {
  return state.actionReceipts?.find(r => r.id === id && r.userId === userId && r.at + RECEIPT_TTL_MS > now)
}

export function withMutationReceipt(state: StoredClubState, receipt: MutationReceipt, prior: StoredClubState): DemoState {
  const history = (prior.actionReceipts ?? []).filter(r => r.at + RECEIPT_TTL_MS > receipt.at)
  const next: StoredClubState = { ...state, actionReceipts: [...history.slice(-(MAX_RECEIPTS - 1)), receipt] }
  return next
}

export function withoutMutationReceipts(state: StoredClubState): DemoState {
  if (!Object.hasOwn(state, "actionReceipts")) return state
  const { actionReceipts, ...rest } = state
  void actionReceipts
  return rest
}
