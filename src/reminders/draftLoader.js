import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
let loaded = null;
let loading = null;
/** Listeners waiting for the draft code to load (subscribeDraftStore). */
const waiting = new Set();
/** The draft code if it has loaded, else null (Send all reads it at click time). */
export const loadedDraftModule = () => loaded;
export function loadDraftModule() {
    loading ?? (loading = import("./draft").then(module => { loaded = module; [...waiting].forEach(wake => wake()); return module; }));
    return loading;
}
/** Subscribe to the drafts, also before the draft code has loaded (the first change is the load itself). */
export function subscribeDraftStore(listener) {
    if (loaded)
        return loaded.subscribeDrafts(listener);
    let off = null;
    const wake = () => { waiting.delete(wake); off = loaded.subscribeDrafts(listener); listener(); };
    waiting.add(wake);
    return () => { waiting.delete(wake); off?.(); };
}
export function draftsAfterAction(type, before, after) {
    if (!loaded || before === after)
        return;
    if (type === "reset" || type === "replace" || type === "completeSetup" || before.viewerId !== after.viewerId)
        loaded.clearDrafts();
    else if (before.org?.settings?.reminderMode !== after.org?.settings?.reminderMode)
        loaded.forgetGmail();
}
const none = () => () => { };
/** Load the draft code when `want` is true, and read this person's draft (re-rendering when it changes). */
export function useRowDraft(want, groupId, recipientId, day) {
    const [, ready] = useState(0);
    useEffect(() => {
        if (!want || loaded)
            return;
        let current = true;
        void loadDraftModule().then(() => { if (current)
            ready(n => n + 1); });
        return () => { current = false; };
    }, [want]);
    const drafts = loaded;
    const read = useCallback(() => drafts?.findDraft(groupId, recipientId, day), [drafts, groupId, recipientId, day]);
    const draft = useSyncExternalStore(drafts ? drafts.subscribeDrafts : none, read, read);
    return { drafts, draft };
}
/** Why Send all is off (contract §4: disabled, and say why), kept current as drafts change; null when nothing stops it. */
export function useSendAllBlocker(groups, day) {
    const read = useCallback(() => loaded?.sendAllBlocker(groups, day) ?? null, [groups, day]);
    return useSyncExternalStore(subscribeDraftStore, read, read);
}
