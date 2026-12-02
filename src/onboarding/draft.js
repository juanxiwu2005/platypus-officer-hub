import { jsx as _jsx } from "react/jsx-runtime";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { useStore } from "../data/store";
import { clubDraft } from "../data/settings";
import { DEFAULT_CLUB_BUFFER_DAYS, validClubBuffer } from "../data/settingsDefaults";
import { orgSteps } from "../engine/playbooks";
import { withOwners } from "../engine/workflow";
import { deleteJson, loadJson, saveJson } from "../lib/localDocs";
import { presetGroups } from "./founder/setup/groups";
const DRAFT_ID = "onboarding-draft"; // an older "setup-draft" record is left as it is (its importer was removed in ob-6)
const TAB_KEY = "platypus.v1.onboarding.draft"; // sessionStorage: which saved draft belongs to this tab's current walkthrough
const WEEK = 7 * 86400000;
const SAVE_DELAY = 250;
const LOAD_LIMIT = 1500; // a browser database that never answers must not hold the walkthrough back
const DraftContext = createContext(null);
const readTab = () => { try {
    return window.sessionStorage.getItem(TAB_KEY);
}
catch {
    return null;
} };
const writeTab = (id) => { try {
    if (id)
        window.sessionStorage.setItem(TAB_KEY, id);
    else
        window.sessionStorage.removeItem(TAB_KEY);
}
catch { /* storage blocked: a reload starts over */ } };
const newTab = () => { const id = crypto.randomUUID(); writeTab(id); return id; };
/**
 * A new walkthrough's draft. It keeps what a real tool would start with (the standard officer roles with fictional sample officers, the club's
 * workflow and buffer) and leaves empty what only the president can say: the club name, the mission, the goals and the first event.
 */
export function freshDraft(state) {
    const base = clubDraft(state);
    const club = { ...base, name: "", mission: "", goals: [], workspace: { ...base.workspace, planningNotes: "", files: [] } };
    return {
        club, doc: null, reading: { status: "idle" }, applied: false, structureTouched: false, missionTouched: false,
        steps: withOwners(orgSteps(state), club.roles), workflowBranches: state.org.eventWorkflow?.branches ? structuredClone(state.org.eventWorkflow.branches) : undefined, workflowTouched: false,
        // Any saved value Settings accepts (0 to 10) is kept, even one the setup buttons do not show; only a damaged value falls back to the default.
        buffer: validClubBuffer(state.org.settings.clubBufferBusinessDays) ? state.org.settings.clubBufferBusinessDays : DEFAULT_CLUB_BUFFER_DAYS,
        sentence: "", event: null, date: "", source: "", confirmed: false,
        inviteCode: crypto.randomUUID(), skipped: [],
        start: null, teams: presetGroups(), roleTeams: {},
    };
}
/**
 * Holds the founder draft and keeps a copy in this browser (IndexedDB) so a reload, or a phone reloading the tab after switching apps, comes back
 * to the same screen with everything typed so far. Only the copy saved by this tab's current walkthrough is restored (sessionStorage says which):
 * a new attempt, another tab or a finished walkthrough never brings an old draft back. The screens are shown once the saved copy has been read,
 * so each screen starts from the restored draft.
 */
export function OnboardingDraftProvider({ children }) {
    const { state } = useStore();
    const stateRef = useRef(state);
    useEffect(() => { stateRef.current = state; }, [state]);
    const [draft, setDraft] = useState(() => freshDraft(state));
    // The welcome page and the doors that begin an attempt (start, test) show at once: they start fresh anyway. Every other address waits for the
    // saved copy: the flow screens, and the old addresses that only forward to one of them (src/App.tsx).
    const { pathname } = useLocation();
    const [ready, setReady] = useState(() => /^\/welcome\/?$/.test(pathname) || /^\/welcome\/(start|test\/)/.test(pathname));
    const wasReset = useRef(false);
    const latest = useRef(draft);
    const dirty = useRef(false);
    const closed = useRef(false); // after clear(): nothing is saved again until reset()
    const pending = useRef(null); // the save that is waiting; clear() cancels it so it cannot bring the draft back
    useEffect(() => {
        let on = true;
        const tab = readTab();
        const give = setTimeout(() => { if (on)
            setReady(true); }, LOAD_LIMIT);
        void loadJson(DRAFT_ID).then(r => {
            if (!on)
                return;
            const v = r?.value;
            if (r && tab && v?.tab === tab && v.club && Date.now() - Date.parse(r.savedAt) < WEEK && !dirty.current && !wasReset.current) {
                const { tab: _tab, reading, ...rest } = v;
                void _tab;
                setDraft(d => ({ ...d, ...rest, reading: reading?.status === "ready" ? reading : { status: "idle" } }));
            }
            setReady(true);
        });
        return () => { on = false; clearTimeout(give); };
    }, []);
    const save = useCallback(() => {
        if (pending.current) {
            clearTimeout(pending.current);
            pending.current = null;
        }
        if (!dirty.current || closed.current)
            return;
        const tab = readTab() ?? newTab();
        const { reading, ...rest } = latest.current;
        // A reading still in progress is not kept: after a reload the shell starts it again (useResumeReading).
        void saveJson(DRAFT_ID, { ...rest, tab, ...(reading.status === "ready" && reading.pending === 0 ? { reading } : {}) });
    }, []);
    useEffect(() => {
        latest.current = draft;
        if (!dirty.current || closed.current)
            return;
        pending.current = setTimeout(save, SAVE_DELAY);
        return () => { if (pending.current) {
            clearTimeout(pending.current);
            pending.current = null;
        } };
    }, [draft, save]);
    // A phone hides the page before it may throw it away: save at once then, and when the page or the walkthrough is left.
    useEffect(() => {
        const hidden = () => { if (document.visibilityState === "hidden")
            save(); };
        document.addEventListener("visibilitychange", hidden);
        window.addEventListener("pagehide", save);
        return () => { document.removeEventListener("visibilitychange", hidden); window.removeEventListener("pagehide", save); save(); };
    }, [save]);
    const update = useCallback((fn) => { dirty.current = true; setDraft(fn); }, []);
    const patch = useCallback((next) => update(d => ({ ...d, ...next })), [update]);
    const clear = useCallback(() => {
        closed.current = true;
        dirty.current = false;
        if (pending.current) {
            clearTimeout(pending.current);
            pending.current = null;
        }
        // Forget the tab's walkthrough first: a save already on its way can then never be restored, whatever order the browser database runs in (OB-09 race).
        writeTab(null);
        void deleteJson(DRAFT_ID);
    }, []);
    const reset = useCallback(() => {
        if (pending.current) {
            clearTimeout(pending.current);
            pending.current = null;
        }
        closed.current = false;
        dirty.current = false;
        wasReset.current = true;
        newTab();
        void deleteJson(DRAFT_ID);
        setDraft(freshDraft(stateRef.current));
    }, []);
    const value = useMemo(() => ({ draft, patch, update, reset, clear }), [draft, patch, update, reset, clear]);
    return _jsx(DraftContext.Provider, { value: value, children: ready ? children : null });
}
export function useOnboardingDraft() { const value = useContext(DraftContext); if (!value)
    throw new Error("OnboardingDraftProvider is required"); return value; }
