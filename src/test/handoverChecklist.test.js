import { describe, expect, it } from "vitest";
import { seedDemo } from "../data/seed";
import { starterChecklist } from "../data/checklistStarter";
import { itemsForRole } from "../lib/checklist";
import { checklistCount, checklistOpen, checklistSnapshot, mayAddChecklist, mayTickChecklist, sanitizeHandoverChecklist } from "../lib/handoverChecklist";
import { seasonRecord } from "../data/handoff";
// Stage A of the handover checklist (docs/feedback-fix/HANDOVER_CHECKLIST_CONTRACT.md §2): the frozen pure helpers.
const counter = () => { let n = 0; return () => `ck-${++n}`; };
const base = () => {
    const s = { ...seedDemo(), handoff: null, handoffRoles: [], viewerId: "alex" };
    return { ...s, org: { ...s.org, onboardingChecklist: starterChecklist(s, counter()) } };
};
const named = (s, roleId, incomingId, patch = {}) => ({ ...s, handoffRoles: [{ ...seasonRecord(s.roles.find(r => r.id === roleId)), incomingId, ...patch }] });
describe("checklistSnapshot", () => {
    it("copies the role's template items in order, with the module's title and when, none ticked", () => {
        const s = base();
        const snap = checklistSnapshot(s, "r-fin");
        const expected = itemsForRole(s.org.onboardingChecklist, "r-fin");
        expect(snap.map(i => i.id)).toEqual(expected.map(x => x.item.id));
        expect(snap.length).toBeGreaterThan(0);
        expect(snap.every(i => !i.doneOn && !i.doneBy)).toBe(true);
        const first = expected[0];
        expect(snap[0]).toEqual({ id: first.item.id, title: first.item.title, module: first.module.title, when: first.item.when ?? first.module.when });
    });
    it("is empty without a template, or for a role that gets nothing", () => {
        const s = base();
        expect(checklistSnapshot({ ...s, org: { ...s.org, onboardingChecklist: undefined } }, "r-fin")).toEqual([]);
        expect(checklistSnapshot(s, "r-missing")).toEqual([]);
    });
});
describe("checklistCount and checklistOpen", () => {
    const list = [
        { id: "a", title: "A", module: "M", when: "day1", doneOn: "2026-11-30", doneBy: "alex" },
        { id: "b", title: "B", module: "M", when: "week2" },
    ];
    it("counts ticked items, and is null with no checklist", () => {
        expect(checklistCount({ checklist: list })).toEqual({ done: 1, total: 2 });
        expect(checklistCount({ checklist: [] })).toBeNull();
        expect(checklistCount({})).toBeNull();
        expect(checklistCount(undefined)).toBeNull();
        expect(checklistOpen({ checklist: list }).map(i => i.id)).toEqual(["b"]);
    });
});
describe("who may tick and add", () => {
    const item = { id: "a", title: "A", module: "M", when: "day1" };
    it("the lead and the next officer may tick, also after the handover; the outgoing officer may not", () => {
        const s = named(base(), "r-fin", "jordan", { checklist: [item] });
        expect(mayTickChecklist(s, "r-fin")).toBe(true);
        expect(mayTickChecklist({ ...s, viewerId: "jordan" }, "r-fin")).toBe(true);
        expect(mayTickChecklist({ ...s, viewerId: "maya" }, "r-fin")).toBe(false);
        expect(mayTickChecklist({ ...s, viewerId: "sam" }, "r-fin")).toBe(false);
        const done = named(base(), "r-fin", "jordan", { checklist: [item], completed: true });
        expect(mayTickChecklist({ ...done, viewerId: "jordan" }, "r-fin")).toBe(true);
        // No copy yet: the template's items show live and may be ticked (the first tick saves the copy); no template, nothing to tick.
        expect(mayTickChecklist(named(base(), "r-fin", "jordan"), "r-fin")).toBe(true);
        const bare = base();
        expect(mayTickChecklist(named({ ...bare, org: { ...bare.org, onboardingChecklist: undefined } }, "r-fin", "jordan"), "r-fin")).toBe(false);
    });
    it("only the lead may add, once someone is named, before the handover, when the record has none and the template has items", () => {
        const s = named(base(), "r-fin", "jordan");
        expect(mayAddChecklist(s, "r-fin")).toBe(true);
        expect(mayAddChecklist({ ...s, viewerId: "jordan" }, "r-fin")).toBe(false);
        expect(mayAddChecklist(named(base(), "r-fin", "jordan", { checklist: [item] }), "r-fin")).toBe(false);
        expect(mayAddChecklist(named(base(), "r-fin", "jordan", { completed: true }), "r-fin")).toBe(false);
        expect(mayAddChecklist({ ...s, org: { ...s.org, onboardingChecklist: undefined } }, "r-fin")).toBe(false);
        expect(mayAddChecklist({ ...s, handoffRoles: [{ ...s.handoffRoles[0], incomingId: null }] }, "r-fin")).toBe(false);
    });
});
describe("sanitizeHandoverChecklist", () => {
    it("keeps a valid list as the same array", () => {
        const list = [{ id: "a", title: "A", module: "M", when: "day1", doneOn: "2026-11-30", doneBy: "alex" }];
        expect(sanitizeHandoverChecklist(list)).toBe(list);
    });
    it("drops what is not a list, bad items and duplicates, and a bad day with its person", () => {
        expect(sanitizeHandoverChecklist("x")).toBeUndefined();
        expect(sanitizeHandoverChecklist([])).toBeUndefined();
        expect(sanitizeHandoverChecklist([{ id: "", title: "A", module: "M", when: "day1" }])).toBeUndefined();
        const out = sanitizeHandoverChecklist([
            { id: "a", title: "  Join   chat ", module: "M", when: "day1", doneOn: "2026-13-40", doneBy: "alex", extra: 1 },
            { id: "a", title: "Again", module: "M", when: "day1" },
            { id: "b", title: "B", module: "M", when: "soon" },
            null,
            { id: "c", title: "C", when: "week2", doneBy: "alex" },
        ]);
        expect(out).toEqual([{ id: "a", title: "Join chat", module: "M", when: "day1" }, { id: "c", title: "C", module: "", when: "week2" }]);
    });
});
