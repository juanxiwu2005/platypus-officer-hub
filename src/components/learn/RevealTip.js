import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useId, useRef, useState } from "react";
import { useTouch } from "../ui";
import { describeHover, publishUi, routeOf } from "../../lib/uiLog";
/**
 * An (i) button whose card is in the DOM only while it is open. The shared Hover / Info keep their card in the page
 * (hidden), so its words would count toward the page word budget; this one renders nothing until it opens. It reuses
 * the Hover classes, so it looks and behaves the same: hover or focus on a computer, a tap (a bottom sheet) on touch,
 * Escape or a tap elsewhere closes it. It writes the same `ui.hover` research event when it closes.
 */
export function RevealTip({ label, logName, children }) {
    const touch = useTouch();
    const [open, setOpen] = useState(false);
    const box = useRef(null);
    const id = useId();
    const since = useRef(null);
    const show = (via) => {
        if (!since.current)
            since.current = { at: Date.now(), via, route: routeOf(window.location.hash).path };
        setOpen(true);
    };
    const hide = () => {
        const s = since.current;
        since.current = null;
        setOpen(false);
        const ev = s && box.current ? describeHover(box.current, Date.now() - s.at, s.via, s.route) : null;
        if (ev)
            publishUi(ev);
    };
    const hideRef = useRef(hide);
    hideRef.current = hide;
    useEffect(() => {
        if (!open)
            return;
        const away = (e) => { if (!box.current?.contains(e.target))
            hideRef.current(); };
        const esc = (e) => { if (e.key === "Escape")
            hideRef.current(); };
        document.addEventListener("pointerdown", away);
        window.addEventListener("keydown", esc);
        return () => { document.removeEventListener("pointerdown", away); window.removeEventListener("keydown", esc); };
    }, [open]);
    const desk = touch ? {} : {
        onMouseEnter: () => show("mouse"),
        onMouseLeave: () => { if (!box.current?.contains(document.activeElement))
            hide(); },
        onFocus: () => show("focus"),
        onBlur: (e) => { if (!e.currentTarget.contains(e.relatedTarget))
            hide(); },
    };
    return _jsxs("span", { ref: box, className: "hover info-wrap lp-tip", "data-open": touch ? open : undefined, ...desk, children: [_jsx("button", { type: "button", className: "info", "aria-label": label, "data-log-name": logName, "aria-expanded": open, "aria-describedby": open ? id : undefined, onClick: e => { e.stopPropagation(); if (!touch)
                    show("mouse");
                else if (open)
                    hide();
                else
                    show("tap"); }, children: _jsxs("svg", { viewBox: "0 0 16 16", "aria-hidden": "true", children: [_jsx("circle", { cx: "8", cy: "8", r: "7", fill: "none", stroke: "currentColor", strokeWidth: "1.4" }), _jsx("path", { d: "M8 7v4.2M8 4.6v.1", stroke: "currentColor", strokeWidth: "1.6", strokeLinecap: "round" })] }) }), open && _jsx("span", { className: "hover-card", role: "tooltip", id: id, children: children })] });
}
