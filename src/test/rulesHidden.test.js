import { describe, expect, it } from "vitest";
import { PAGES, RULES_VISIBLE } from "../routes";
// Juanxi 2026-11-30: Rules is hidden (rule questions go to Ask). The page stays; only its navigation item and links go.
describe("Rules hidden", () => {
    it("Rules is off, and its page entry is hidden rather than removed", () => {
        expect(RULES_VISIBLE).toBe(false);
        const rules = PAGES.find(p => p.path === "/rules");
        expect(rules?.group).toBe("hidden");
        expect(PAGES.filter(p => p.group === "main").map(p => p.label)).toEqual(["Reminders", "Plan", "Team", "Playbook"]);
    });
});
