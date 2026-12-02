import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { NavLink } from "react-router-dom";
import { Logo } from "../icons";
import { useStore } from "../../data/store";
import { useRail } from "../rail/RailContext";
import { DemoMenu } from "./DemoMenu";
import { Bell } from "./Bell";
export function TopBar({ onReset }) {
    const { state } = useStore();
    const rail = useRail();
    // "View as", "AI features" and the club name (on a phone) live in the Demo menu (I12); the old phone "⋯" panel is gone.
    // The line under the top bar only shows once the page has scrolled under it (DX-23).
    const [scrolled, setScrolled] = useState(false);
    useEffect(() => {
        const on = () => setScrolled(window.scrollY > 0);
        on();
        window.addEventListener("scroll", on, { passive: true });
        return () => window.removeEventListener("scroll", on);
    }, []);
    return (_jsx("header", { className: "topbar", "data-scrolled": scrolled, children: _jsxs("div", { className: "bar-in", children: [_jsxs(NavLink, { to: "/", className: "brand", children: [_jsx(Logo, {}), _jsxs("div", { children: [_jsx("b", { children: "Platypus" }), " ", _jsx("span", { children: state.org.name })] })] }), _jsxs("div", { className: "controls", children: [_jsx(DemoMenu, { onReset: onReset }), _jsx(Bell, {}), _jsxs("button", { type: "button", className: `btn ask-toggle ${rail.open ? "on" : ""}`, "aria-pressed": rail.open, onClick: () => rail.setOpen(!rail.open), "data-testid": "ask-toggle", children: [_jsx("svg", { viewBox: "0 0 20 20", "aria-hidden": "true", children: _jsx("path", { d: "M4 5.5A2.5 2.5 0 016.5 3h7A2.5 2.5 0 0116 5.5v5a2.5 2.5 0 01-2.5 2.5H9l-3.5 3v-3A2.5 2.5 0 014 10.5z", fill: "none", stroke: "currentColor", strokeWidth: "1.6", strokeLinejoin: "round" }) }), "Ask Platypus"] })] })] }) }));
}
