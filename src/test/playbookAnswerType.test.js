import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import postcss from "postcss";
import { AnswerFields } from "../components/playbook/AnswerFields";
import { ReasonChoices } from "../components/playbook/PlaybookDetail";
import PlaybookSettings from "../components/settings/PlaybookSettings";
import { StoreProvider } from "../data/store";
import { seedDemo } from "../data/seed";
/**
 * Playbook "Answer type" (Tip / Club rule) could not be chosen (Juanxi, 2026-12-02): the generic `.field input { width: 100% }`
 * also matched the two radios inside the `.field` fieldset, so in their inline-flex labels the radios were squeezed to nothing and
 * only the words showed. jsdom has no layout, so the guard walks every stylesheet and fails on any rule that would stretch a radio
 * or checkbox of this form; the second test checks that choosing an answer type still changes the value. Design A (Juanxi, 2026-12-02)
 * turned the answer type into two buttons, so the guard now covers the report reasons in Details, the radios that are left.
 */
afterEach(cleanup);
function Harness() {
    const [kind, setKind] = useState("experience");
    const [text, setText] = useState("");
    const [reason, setReason] = useState("outdated");
    return _jsxs(StoreProvider, { initial: seedDemo(undefined, "v2"), children: [_jsxs("form", { className: "pb-detail-form", children: [_jsx(AnswerFields, { manage: true, kind: kind, setKind: setKind, text: text, setText: setText }), _jsx(ReasonChoices, { name: "reason", value: reason, onChange: setReason }), _jsx("output", { "data-testid": "kind", children: kind })] }), _jsx(PlaybookSettings, {})] });
}
const root = path.resolve(__dirname, "../..");
function cssFiles(dir, out = []) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (entry.name !== "archive")
                cssFiles(p, out);
        }
        else if (p.endsWith(".css"))
            out.push(p);
    }
    return out;
}
// A declaration that stretches the control with its container instead of letting it keep its own size.
const STRETCH = (prop, value) => (prop === "width" || prop === "flex-basis" || prop === "inline-size") && /%|fill|stretch/.test(value) || prop === "flex" && /^\d/.test(value) && !/^0\b|none/.test(value);
describe("Playbook answer type", () => {
    it("no stylesheet stretches the report reason radios or the Settings › Playbook radios and checkbox", () => {
        render(_jsx(Harness, {}));
        const radios = [...screen.getAllByRole("radio"), ...screen.getAllByRole("checkbox")];
        expect(radios).toHaveLength(8);
        const offenders = [];
        for (const file of cssFiles(path.join(root, "src"))) {
            postcss.parse(readFileSync(file, "utf8")).walkRules(rule => {
                if (rule.parent?.type === "atrule" && /keyframes/.test(rule.parent.name))
                    return;
                const decl = rule.nodes.find(n => n.type === "decl" && STRETCH(n.prop, n.value));
                if (!decl)
                    return;
                for (const selector of rule.selectors) {
                    if (selector.includes("::"))
                        continue; // pseudo-elements are not the input itself
                    if (radios.some(r => r.matches(selector)))
                        offenders.push(`${path.relative(root, file)}:${rule.source?.start?.line} ${selector} { ${decl.prop}: ${decl.value} }`);
                }
            });
        }
        expect(offenders).toEqual([]);
    });
    it("choosing Club rule and then Tip changes the answer type", () => {
        render(_jsx(Harness, {}));
        expect(screen.getByTestId("kind").textContent).toBe("experience");
        fireEvent.click(screen.getByRole("button", { name: "Club rule" }));
        expect(screen.getByRole("button", { name: "Club rule" }).getAttribute("aria-pressed")).toBe("true");
        expect(screen.getByTestId("kind").textContent).toBe("club");
        fireEvent.click(screen.getByRole("button", { name: "Tip" }));
        expect(screen.getByRole("button", { name: "Tip" }).getAttribute("aria-pressed")).toBe("true");
        expect(screen.getByTestId("kind").textContent).toBe("experience");
    });
});
