import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useId, useRef, useState } from "react";
import "./workflowLibrary.css";
/** Small disclosure menu: Escape, outside click and choosing an item close it; focus returns to the trigger. */
export function MenuButton({ label, items, className = "btn small", ariaLabel, align = "end" }) {
    const [open, setOpen] = useState(false);
    const wrap = useRef(null), trigger = useRef(null), list = useRef(null);
    const id = useId();
    const enabled = () => [...(list.current?.querySelectorAll("[role=menuitem]:not([disabled])") ?? [])];
    const close = (refocus) => { setOpen(false); if (refocus)
        trigger.current?.focus(); };
    useEffect(() => {
        if (!open)
            return;
        enabled()[0]?.focus();
        const outside = (event) => { if (!wrap.current?.contains(event.target))
            setOpen(false); };
        document.addEventListener("pointerdown", outside);
        return () => document.removeEventListener("pointerdown", outside);
    }, [open]);
    const onKey = (event) => {
        if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            close(true);
            return;
        }
        if (event.key === "Tab") {
            setOpen(false);
            return;
        }
        const buttons = enabled();
        if (!buttons.length)
            return;
        const at = buttons.indexOf(document.activeElement);
        const next = event.key === "ArrowDown" ? (at + 1) % buttons.length : event.key === "ArrowUp" ? (at - 1 + buttons.length) % buttons.length : event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : -1;
        if (next < 0)
            return;
        event.preventDefault();
        buttons[next].focus();
    };
    return _jsxs("div", { className: "mb-wrap", ref: wrap, children: [_jsxs("button", { ref: trigger, type: "button", className: className, "aria-label": ariaLabel, "aria-haspopup": "menu", "aria-expanded": open, "aria-controls": open ? id : undefined, onClick: () => setOpen(!open), onKeyDown: event => { if (event.key === "ArrowDown" && !open) {
                    event.preventDefault();
                    setOpen(true);
                } }, children: [label, _jsx("span", { className: "mb-caret", "aria-hidden": "true", children: "\u25BE" })] }), open && _jsx("div", { ref: list, id: id, role: "menu", className: `mb-menu mb-${align}`, onKeyDown: onKey, children: items.map(item => _jsx("button", { type: "button", role: "menuitem", className: "mb-item", disabled: item.disabled, title: item.hint, onClick: () => { close(true); item.onSelect(); }, children: item.label }, item.label)) })] });
}
