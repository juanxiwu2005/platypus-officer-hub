import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useId } from "react";
import { Icons } from "../icons";
import { RevealTip } from "./RevealTip";
/**
 * The reading list, one compact row each. Without `handover`, the "why" line is in the DOM only while its (i) card is open.
 * Open first (Juanxi 2026-11-30): an item's toggle is disabled, with "Open it first" under it, until its link was opened; an item
 * already marked read keeps its toggle, so it can still be unmarked.
 */
export function ReadingList({ items, onToggle, onOpen, readOnly, handover }) {
    const hint = useId();
    // A click (or Enter, which clicks a link) and a middle click both open the link in a new tab.
    const opened = (id) => (e) => { if (!readOnly && (e.type === "click" || e.button === 1))
        onOpen?.(id); };
    return _jsx("ul", { className: `lp-reading ctl-sm${handover ? " lp-reading-handover" : ""}`, "data-testid": "reading-list", children: items.map(item => {
            // An item with no link has nothing to open, so it is never locked.
            const locked = !item.read && !item.opened && !!item.href;
            const hintId = `${hint}-${item.id}`;
            const logName = item.custom ? { "data-log-name": handover ? "I read this (club reading)" : "Mark read (club reading)" } : {};
            const toggle = { "aria-pressed": item.read, disabled: locked, "aria-describedby": locked ? hintId : undefined, onClick: () => onToggle(item.id, !item.read), ...logName };
            return _jsxs("li", { className: item.read ? "is-read" : undefined, "data-reading-id": item.id, children: [_jsxs("span", { className: "lp-reading-title", children: [item.href
                                ? _jsx("a", { href: item.href, target: "_blank", rel: "noopener noreferrer", "aria-label": `${item.title} (opens in a new tab)`, onClick: opened(item.id), onAuxClick: opened(item.id), ...(item.custom ? { "data-log-name": "Club reading", "data-log-href": "omit" } : {}), children: item.title })
                                : item.title, handover && item.why && _jsx("span", { className: "lp-reading-why", children: item.why })] }), !handover && item.why && _jsx(RevealTip, { label: `Why read ${item.title}`, logName: item.custom ? "Why read (club reading)" : undefined, children: item.why }), readOnly
                        ? item.read && _jsxs("span", { className: "lp-read-state", children: [Icons.check, "Read"] })
                        : _jsxs("span", { className: "lp-read-act", children: [handover
                                    ? _jsxs("button", { type: "button", className: "btn lp-read-btn", "aria-label": `I read this: ${item.title}`, ...toggle, children: [item.read && Icons.check, "I read this"] })
                                    : _jsx("button", { type: "button", className: "btn lp-read-btn", "aria-label": `Mark read: ${item.title}`, ...toggle, children: item.read ? _jsxs(_Fragment, { children: [Icons.check, "Read"] }) : "Mark read" }), locked && _jsx("span", { id: hintId, className: "lp-read-hint", children: "Open it first" })] })] }, item.id);
        }) });
}
