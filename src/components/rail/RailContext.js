import { jsx as _jsx } from "react/jsx-runtime";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { emitUi } from "../../lib/uiLog";
const RailCtx = createContext(null);
/**
 * v2 (Juanxi, 2026-12-02): the panel now stays open on every page, so a "hidden" choice saved under the v1 key no longer
 * applies and everyone starts with it open once. Hiding it with > is still remembered.
 */
const OPEN_KEY = "platypus.v2.railOpen";
const wide = () => typeof window !== "undefined" && !!window.matchMedia?.("(min-width: 1200px)").matches;
/** True when the rail sits beside the page; on narrower screens it covers the page. */
export const railBesidePage = wide;
function initialOpen() {
    if (!wide())
        return false;
    try {
        const v = window.localStorage.getItem(OPEN_KEY);
        if (v === "0")
            return false;
    }
    catch { /* storage unavailable */ }
    return true;
}
export function RailProvider({ children }) {
    const [open, setOpenState] = useState(initialOpen);
    const [tab, setTab] = useState("ask");
    const [detail, setDetail] = useState(null);
    const [workflowDetail, setWorkflowDetailState] = useState(null);
    const openedForDetail = useRef(false);
    const openRef = useRef(open);
    openRef.current = open;
    // What had focus when Details opened, so closing Details can give focus back (keyboard users).
    const returnFocus = useRef(null);
    const detailOpen = useRef(false);
    const [pending, setPending] = useState(null);
    const setOpen = useCallback((v) => {
        setOpenState(v);
        if (wide())
            try {
                window.localStorage.setItem(OPEN_KEY, v ? "1" : "0");
            }
            catch { /* storage unavailable */ }
    }, []);
    const show = useCallback((d) => {
        const a = document.activeElement;
        // A new page trigger replaces the previous one; nested editors inside the rail keep that page trigger.
        if (a instanceof HTMLElement && a !== document.body && !a.closest(".rail"))
            returnFocus.current = a;
        else if (!detailOpen.current)
            returnFocus.current = null;
        detailOpen.current = true;
        // Research log: what was opened (kind and id of fictional data), not its content.
        emitUi("ui.details", { action: "open", kind: d.kind, id: "id" in d ? d.id : "eventId" in d ? d.eventId : null });
        setDetail(d);
        setTab("details");
        if (!openRef.current)
            openedForDetail.current = true;
        setOpenState(true);
    }, []);
    const closeDetail = useCallback(() => {
        if (detailOpen.current)
            emitUi("ui.details", { action: "close" });
        detailOpen.current = false;
        const back = returnFocus.current;
        returnFocus.current = null;
        if (back)
            setTimeout(() => { if (back.isConnected)
                back.focus(); }, 0);
        setDetail(null);
        setWorkflowDetailState(null);
        if (!wide()) {
            setTab("ask");
            if (openedForDetail.current)
                setOpenState(false);
        }
        openedForDetail.current = false;
    }, []);
    const setWorkflowDetail = useCallback((content) => {
        // Selecting a task explicitly calls show(). Refreshing its controlled form
        // must not reopen a rail the person just hid (for example after autosave).
        setWorkflowDetailState(content);
    }, []);
    const [askContext, setAskContext] = useState(null);
    const ask = useCallback((text, send = false) => {
        setAskContext(null);
        setPending(p => ({ text, send, n: (p?.n ?? 0) + 1 }));
        setTab("ask");
        setOpenState(true);
    }, []);
    const askAbout = useCallback((context) => {
        setAskContext(context);
        setPending(p => ({ text: context.question, send: false, n: (p?.n ?? 0) + 1 }));
        setTab("ask");
        setOpenState(true);
    }, []);
    const clearAskContext = useCallback(() => setAskContext(null), []);
    const takePending = useCallback(() => setPending(null), []);
    const [reviewEventId, setReviewEventId] = useState(null);
    const requestReview = useCallback((eventId, stay = false) => { setReviewEventId(eventId); if (!stay)
        setTab("ask"); setOpenState(true); }, []);
    const takeReview = useCallback(() => setReviewEventId(null), []);
    const presses = useRef(0);
    const newEvent = useCallback(() => { presses.current += 1; show({ kind: "newEvent", n: presses.current }); }, [show]);
    // "/" focuses the Ask box from anywhere (unless typing in a field).
    useEffect(() => {
        const onKey = (e) => {
            const t = e.target;
            if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey || (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))))
                return;
            e.preventDefault();
            setTab("ask");
            setOpenState(true);
            setTimeout(() => document.getElementById("ask-input")?.focus(), 30);
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, []);
    const value = useMemo(() => ({ open, setOpen, tab, setTab, detail, show, closeDetail, setWorkflowDetail, workflowDetail, ask, askAbout, askContext, clearAskContext, pending, takePending, reviewEventId, requestReview, takeReview, newEvent }), [open, setOpen, tab, detail, show, closeDetail, setWorkflowDetail, workflowDetail, ask, askAbout, askContext, clearAskContext, pending, takePending, reviewEventId, requestReview, takeReview, newEvent]);
    return _jsx(RailCtx.Provider, { value: value, children: children });
}
export function useRail() {
    const v = useContext(RailCtx);
    if (!v)
        throw new Error("useRail must be used inside <RailProvider>");
    return v;
}
/** For components that may render outside the main layout (officer page, tests). */
export function useOptionalRail() {
    return useContext(RailCtx);
}
