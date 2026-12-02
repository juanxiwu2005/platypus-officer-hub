import { useCallback, useSyncExternalStore } from "react";
/**
 * I3 (2026-11-27) put a one-click Mark done beside the status. Juanxi (2026-11-28): it repeated Submit & mark done and
 * did not match the primary button, so completing has one button again, under Details. TaskProgress still offers this
 * place beside the status, where TaskSubmission renders its Undo mark done through a portal after completion.
 */
const slots = new Map(), listeners = new Set();
const emit = () => listeners.forEach(l => l());
const subscribe = (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const doneSlotKey = (nodeId, actorId, authorization) => JSON.stringify([nodeId, actorId, authorization?.kind ?? null, authorization?.token ?? null]);
/** The ref for TaskProgress's place beside the status menu. */
export function useDoneSlotRef(key) {
    return useCallback((el) => {
        if (el)
            slots.set(key, el);
        else
            slots.delete(key);
        emit();
    }, [key]);
}
/** TaskSubmission reads the place, or null when the status menu is not shown (then it keeps Undo beside its own button). */
export function useDoneSlot(key) {
    return useSyncExternalStore(subscribe, () => slots.get(key) ?? null, () => null);
}
