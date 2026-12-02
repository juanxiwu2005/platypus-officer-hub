import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { Icons } from "../icons";
import { PAGES, isCurrent, planView, playbookView } from "../../routes";
import { useStore, useViewer } from "../../data/store";
import { myOpenWorkCount } from "../../data/myWork";
import { myHandoverActions, myIncomingRoleId, visibleHandoverRoleIds } from "../../lib/handoverSteps";
import { prefersReducedMotion } from "../../lib/motion";
/**
 * Primary pages include Team. More only renders when it has active items; archived Partners and Help have no navigation entry.
 * Settings stays at the bottom. The same list is the phone's scrolling strip (DX-20).
 */
export function SideNav() {
    const { state } = useStore();
    const { person } = useViewer();
    const { pathname } = useLocation();
    // The same number as the open rows of Tasks > My tasks (src/data/myWork.ts), which the Plan item opens.
    const openTaskCount = myOpenWorkCount(state, person.id);
    // Plan opens Tasks and Playbook opens Experience, or the half of each last chosen in this tab (on the item itself, the half on
    // screen). Playbook counts the handover steps that are the viewer's to do now, the same number as its switch's Handoff link
    // (HANDOFF_PLACEMENT_CONTRACT.md §3). A next officer who sees only the role they take over has no board: /handoff sends them on
    // to their role page (src/pages/Handoff.tsx, the same rule), which has no switch. For them the item always opens Experience, and
    // their role page is not remembered as the Handoff half, so Playbook never loops back to the role page.
    const boardRedirects = !!myIncomingRoleId(state) && visibleHandoverRoleIds(state).length === 1;
    useEffect(() => {
        planView.remember(pathname);
        if (!(boardRedirects && (pathname === "/handoff" || pathname.startsWith("/handoff/"))))
            playbookView.remember(pathname);
    }, [pathname, boardRedirects]);
    const handoverCount = myHandoverActions(state).length;
    // The number gives a small pop each time it changes (not when the page first draws), DX-25.
    const lastCount = useRef(openTaskCount);
    const [pops, setPops] = useState(0);
    useLayoutEffect(() => {
        if (lastCount.current === openTaskCount)
            return;
        lastCount.current = openTaskCount;
        if (!prefersReducedMotion())
            setPops(n => n + 1);
    }, [openTaskCount]);
    const more = PAGES.filter(p => p.group === "more");
    const inMore = more.some(p => isCurrent(p, pathname));
    const [moreOpen, setMoreOpen] = useState(inMore);
    useEffect(() => { if (inMore)
        setMoreOpen(true); }, [inMore]);
    const moreId = useId();
    const item = (p) => {
        const current = isCurrent(p, pathname);
        const plan = p.path === "/events";
        const playbook = p.path === "/playbook";
        return _jsxs(Link, { to: plan ? planView.to(pathname) : playbook ? (boardRedirects ? "/playbook" : playbookView.to(pathname)) : p.path, title: p.question, "aria-current": current ? "page" : undefined, className: current ? "active" : undefined, children: [Icons[p.icon], _jsx("span", { children: p.label }), plan && openTaskCount > 0 && _jsxs("span", { className: `count${pops ? " is-pop" : ""}`, "data-testid": "nav-open-tasks", children: [openTaskCount, _jsx("span", { className: "sr-only", children: " open tasks" })] }, pops), playbook && handoverCount > 0 && _jsxs("span", { className: "count", "data-testid": "nav-handover-steps", children: [handoverCount, _jsxs("span", { className: "sr-only", children: [" handover step", handoverCount === 1 ? "" : "s", " for you"] })] })] }, p.path);
    };
    return (_jsxs("nav", { className: "sidenav", "aria-label": "Sections", children: [PAGES.filter(p => p.group === "main").map(item), !!more.length && _jsxs(_Fragment, { children: [_jsxs("button", { type: "button", className: "nav-more", "aria-expanded": moreOpen, "aria-controls": moreId, "data-testid": "nav-more", onClick: () => setMoreOpen(o => !o), children: [Icons.more, _jsx("span", { children: "More" }), _jsx("span", { className: "caret", "aria-hidden": "true" })] }), _jsx("div", { id: moreId, className: "nav-more-items", hidden: !moreOpen, children: more.map(item) })] }), _jsx("div", { className: "group", children: "Reference" }), PAGES.filter(p => p.group === "footer").map(p => (_jsxs(NavLink, { to: p.path, title: p.question, children: [Icons[p.icon], _jsx("span", { children: p.label })] }, p.path)))] }));
}
