import { Fragment as _Fragment, jsx as _jsx } from "react/jsx-runtime";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { RISK_SHAPE } from "../components/ui";
/**
 * DX-05: the three risk states have three different shapes, not only three colours. The browser check used the Handoff board's
 * risk marks, which left with the five-step board (2026-11-29) and no other page draws RiskDot now, so the shapes are checked here;
 * e2e/dx-05-shapes.spec.ts still checks the dark-appearance CSS in the browser.
 */
describe("risk shapes", () => {
    const shapeOf = (color) => {
        const host = document.createElement("svg");
        host.innerHTML = renderToStaticMarkup(_jsx(_Fragment, { children: RISK_SHAPE[color] }));
        return [...host.children].filter(n => !n.classList.contains("glyph")).map(n => n.tagName + (n.getAttribute("d") ?? n.getAttribute("rx") ?? n.getAttribute("r"))).join("|");
    };
    it("each state draws its own outline, and each has a glyph inside", () => {
        const colors = ["red", "yellow", "green"];
        expect(new Set(colors.map(shapeOf)).size).toBe(3);
        for (const c of colors)
            expect(renderToStaticMarkup(_jsx(_Fragment, { children: RISK_SHAPE[c] }))).toContain('class="glyph"');
    });
});
