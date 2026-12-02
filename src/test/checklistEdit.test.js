import { describe, expect, it } from "vitest";
import { MAX_CHECKLIST_ITEMS, MAX_CHECKLIST_MODULES, MAX_ITEM_TITLE, MAX_MODULE_ITEMS, MAX_MODULE_TITLE, countItems } from "../lib/checklist";
import { parsePastedList } from "../lib/checklistParse";
import { addPastedCounted, applyLine, canAddModule, focusAfterRemoveItem, focusAfterRemoveModule, insertItems, itemPlace, itemStep, itemStepWithRoom, limitIn, limitNote, locate, mapItem, moduleFullFor, moveItemTo, moveModuleTo, newItem, newModule, pasteIntoItem, patchModule, removeItem, removeModule, roomIn, } from "../components/settings/onboarding/edit";
import { columnRoles, roleColumnGroups } from "../components/settings/onboarding/columns";
import { seedDemo } from "../data/seed";
import { ensureWorkflowPresetTeams } from "../data/workflowTeamDefaults";
// Unit tests for the matrix editor's immutable edits (src/components/settings/onboarding/edit.ts). Fictional items only.
const counter = (prefix = "n") => { let n = 0; return () => `${prefix}-${n++}`; };
const item = (id, title = `Item ${id}`) => ({ id, title, everyone: true, roleIds: [], hiddenFor: [] });
const mod = (id, items, title = `Module ${id}`) => ({ id, title, when: "week1", items });
const list = (...modules) => ({ version: 1, modules, updatedOn: "2026-11-23" });
const many = (prefix, n) => Array.from({ length: n }, (_, k) => item(`${prefix}${k}`));
const titles = (c) => c.modules.map(m => m.items.map(i => i.id));
const sample = () => list(mod("a", [item("a1"), item("a2")]), mod("b", [item("b1")]), mod("c", []));
describe("new rows", () => {
    it("newItem goes to everyone, keeps a line's when, and caps the title", () => {
        expect(newItem("x")).toEqual({ id: "x", title: "", everyone: true, roleIds: [], hiddenFor: [] });
        expect(newItem("x", { title: "  Meet   your buddy ", when: "day3" })).toEqual({ id: "x", title: "Meet your buddy", when: "day3", everyone: true, roleIds: [], hiddenFor: [] });
        expect(newItem("x", { title: "L".repeat(150) }).title).toHaveLength(MAX_ITEM_TITLE);
    });
    it("newModule has no deadline and a capped name", () => {
        expect(newModule("m", "Tools")).toEqual({ id: "m", title: "Tools", when: "none", items: [] });
        expect(newModule("m", "M".repeat(80)).title).toHaveLength(MAX_MODULE_TITLE);
    });
    it("applyLine caps the title and sets only what the line names", () => {
        const i = { ...item("x"), when: "week1" };
        expect(applyLine(i, { title: "T".repeat(130) })).toEqual({ ...i, title: "T".repeat(MAX_ITEM_TITLE) });
        expect(applyLine(i, { title: "T", when: "day1" })).toEqual({ ...i, title: "T", when: "day1" });
    });
});
describe("reading and patching", () => {
    it("locate finds an item's module and index", () => {
        expect(locate(sample(), "b1")).toEqual({ mi: 1, ii: 0 });
        expect(locate(sample(), "zz")).toBeNull();
    });
    it("patchModule and mapItem change one row and leave the input alone", () => {
        const c = sample();
        expect(patchModule(c, "b", { when: "day1" }).modules[1].when).toBe("day1");
        expect(mapItem(c, "a2", i => ({ ...i, title: "Renamed" })).modules[0].items[1].title).toBe("Renamed");
        expect(c.modules[1].when).toBe("week1");
        expect(c.modules[0].items[1].title).toBe("Item a2");
    });
});
describe("room and limits", () => {
    it("roomIn is the smaller of the module's and the checklist's room", () => {
        expect(roomIn(sample(), sample().modules[0])).toBe(MAX_MODULE_ITEMS - 2);
        const full = list(mod("a", many("a", MAX_MODULE_ITEMS)));
        expect(roomIn(full, full.modules[0])).toBe(0);
        const nearlyFull = list(...Array.from({ length: 5 }, (_, k) => mod(`m${k}`, many(`m${k}-`, k < 4 ? 60 : 50))), mod("last", many("l", 0)));
        expect(countItems(nearlyFull)).toBe(290);
        expect(roomIn(nearlyFull, nearlyFull.modules[5])).toBe(MAX_CHECKLIST_ITEMS - 290);
    });
    it("limitIn names the limit that stops the module", () => {
        const full = list(mod("a", many("a", MAX_MODULE_ITEMS)));
        expect(limitIn(full, full.modules[0])).toBe("module");
        const total = list(...Array.from({ length: 5 }, (_, k) => mod(`m${k}`, many(`m${k}-`, 60))), mod("last", []));
        expect(limitIn(total, total.modules[5])).toBe("total");
    });
    it("canAddModule stops at 20 modules", () => {
        expect(canAddModule(list(...Array.from({ length: MAX_CHECKLIST_MODULES - 1 }, (_, k) => mod(`m${k}`, []))))).toBe(true);
        expect(canAddModule(list(...Array.from({ length: MAX_CHECKLIST_MODULES }, (_, k) => mod(`m${k}`, []))))).toBe(false);
    });
    it("limitNote says what was cut, and nothing when everything went in", () => {
        expect(limitNote({ requested: 60, added: 57, limit: "module" })).toBe("Added 57 of 60 items: a module holds at most 60.");
        expect(limitNote({ requested: 5, added: 2, limit: "total" })).toBe("Added 2 of 5 items: the checklist holds at most 300 items.");
        expect(limitNote({ requested: 4, added: 1, limit: "modules" })).toBe("Added 1 of 4 items: the checklist holds at most 20 modules.");
        expect(limitNote({ requested: 1, added: 0, limit: "module" })).toBe("No room for another item: a module holds at most 60.");
        expect(limitNote({ requested: 3, added: 3, limit: null })).toBeNull();
    });
});
describe("insertItems", () => {
    it("inserts at the index", () => {
        expect(titles(insertItems(sample(), "a", 1, [item("x"), item("y")]))[0]).toEqual(["a1", "x", "y", "a2"]);
    });
    it("drops what does not fit the module, and returns the same checklist when nothing fits", () => {
        const c = list(mod("a", many("a", MAX_MODULE_ITEMS - 1)));
        const next = insertItems(c, "a", 0, [item("x"), item("y")]);
        expect(next.modules[0].items).toHaveLength(MAX_MODULE_ITEMS);
        expect(next.modules[0].items[0].id).toBe("x");
        expect(insertItems(next, "a", 0, [item("z")])).toBe(next);
    });
    it("respects the 300-item total", () => {
        const c = list(...Array.from({ length: 5 }, (_, k) => mod(`m${k}`, many(`m${k}-`, 60))), mod("last", []));
        expect(insertItems(c, "last", 0, [item("x")])).toBe(c);
    });
    it("ignores an unknown module", () => {
        const c = sample();
        expect(insertItems(c, "nope", 0, [item("x")])).toBe(c);
    });
});
describe("removing", () => {
    it("removeItem and removeModule take one row out", () => {
        expect(titles(removeItem(sample(), "a1"))).toEqual([["a2"], ["b1"], []]);
        expect(removeModule(sample(), "b").modules.map(m => m.id)).toEqual(["a", "c"]);
        expect(removeModule(sample(), "nope").modules.map(m => m.id)).toEqual(["a", "b", "c"]);
    });
    it("focus after removing an item: the previous item, else the next, else the module", () => {
        expect(focusAfterRemoveItem(sample(), "a2")).toEqual({ item: "a1" });
        expect(focusAfterRemoveItem(sample(), "a1")).toEqual({ item: "a2" });
        expect(focusAfterRemoveItem(sample(), "b1")).toEqual({ module: "b" });
        expect(focusAfterRemoveItem(sample(), "zz")).toBeNull();
    });
    it("focus after removing a module: the previous module, else the next, else none", () => {
        expect(focusAfterRemoveModule(sample(), "b")).toBe("a");
        expect(focusAfterRemoveModule(sample(), "a")).toBe("b");
        expect(focusAfterRemoveModule(list(mod("only", [])), "only")).toBeNull();
    });
});
describe("moving (drag and drop, keyboard mode)", () => {
    it("moveItemTo moves within a module, counting the index without the item", () => {
        expect(titles(moveItemTo(sample(), "a1", "a", 1))[0]).toEqual(["a2", "a1"]);
        expect(titles(moveItemTo(sample(), "a2", "a", 0))[0]).toEqual(["a2", "a1"]);
        // An index past the end is the end.
        expect(titles(moveItemTo(sample(), "a1", "a", 99))[0]).toEqual(["a2", "a1"]);
    });
    it("moveItemTo moves across modules, between items, at the end, and into an empty module", () => {
        expect(titles(moveItemTo(sample(), "a2", "b", 0))).toEqual([["a1"], ["a2", "b1"], []]);
        expect(titles(moveItemTo(sample(), "a1", "b", 1))).toEqual([["a2"], ["b1", "a1"], []]);
        expect(titles(moveItemTo(sample(), "b1", "c", 0))).toEqual([["a1", "a2"], [], ["b1"]]);
        expect(titles(moveItemTo(sample(), "b1", "a", 1))).toEqual([["a1", "b1", "a2"], [], []]);
    });
    it("moveItemTo returns the same checklist for no change, unknown ids and a full module, and leaves its input alone", () => {
        const c = sample();
        expect(moveItemTo(c, "a1", "a", 0)).toBe(c);
        expect(moveItemTo(c, "zz", "a", 0)).toBe(c);
        expect(moveItemTo(c, "a1", "zz", 0)).toBe(c);
        const full = list(mod("a", [item("x")]), mod("b", many("b", MAX_MODULE_ITEMS)));
        expect(moveItemTo(full, "x", "b", 3)).toBe(full);
        expect(moduleFullFor(full, "x", "b")).toBe(true);
        // Within a full module an item still moves.
        expect(moduleFullFor(full, "b0", "b")).toBe(false);
        expect(moveItemTo(full, "b0", "b", 5).modules[1].items[5].id).toBe("b0");
        moveItemTo(c, "a1", "b", 0);
        expect(titles(c)).toEqual([["a1", "a2"], ["b1"], []]);
    });
    it("moveModuleTo puts a module at an index among the others", () => {
        expect(moveModuleTo(sample(), "c", 0).modules.map(m => m.id)).toEqual(["c", "a", "b"]);
        expect(moveModuleTo(sample(), "a", 2).modules.map(m => m.id)).toEqual(["b", "c", "a"]);
        expect(moveModuleTo(sample(), "a", 1).modules.map(m => m.id)).toEqual(["b", "a", "c"]);
        const c = sample();
        expect(moveModuleTo(c, "b", 1)).toBe(c);
        expect(moveModuleTo(c, "nope", 0)).toBe(c);
        expect(moveModuleTo(c, "a", -5)).toBe(c);
    });
    it("itemStep: one place in the module, then into the neighbour; null at the very ends", () => {
        const c = sample();
        expect(itemStep(c, "a1", 1)).toEqual({ moduleId: "a", index: 1 });
        expect(itemStep(c, "a2", 1)).toEqual({ moduleId: "b", index: 0 });
        expect(itemStep(c, "b1", -1)).toEqual({ moduleId: "a", index: 2 });
        expect(itemStep(c, "b1", 1)).toEqual({ moduleId: "c", index: 0 });
        expect(itemStep(c, "a1", -1)).toBeNull();
        expect(itemStep(moveItemTo(c, "b1", "c", 0), "b1", 1)).toBeNull();
        expect(itemStep(c, "zz", 1)).toBeNull();
    });
    it("itemStepWithRoom (F3): passes over full modules to the next one with room, and refuses only when every module that way is full", () => {
        const full = (id) => mod(id, many(id, MAX_MODULE_ITEMS));
        const c = list(mod("a", [item("a1"), item("a2")]), full("b"), full("c"), mod("d", [item("d1")]));
        // Within its own module, or into a neighbour with room: what itemStep says, nothing skipped.
        expect(itemStepWithRoom(c, "a1", 1)).toEqual({ moduleId: "a", index: 1, skipped: [] });
        expect(itemStepWithRoom(c, "d1", 1)).toBeNull();
        // Down from the end of a: over b and c (full) to the start of d; up from d: over c and b to the end of a.
        const down = itemStepWithRoom(c, "a2", 1);
        expect("full" in down ? null : [down.moduleId, down.index, down.skipped.map(m => m.id)]).toEqual(["d", 0, ["b", "c"]]);
        const up = itemStepWithRoom(c, "d1", -1);
        expect("full" in up ? null : [up.moduleId, up.index, up.skipped.map(m => m.id)]).toEqual(["a", 2, ["c", "b"]]);
        // An item inside a full module still moves within it and out of it.
        expect(itemStepWithRoom(c, "b0", 1)).toEqual({ moduleId: "b", index: 1, skipped: [] });
        expect(itemStepWithRoom(c, "b0", -1)).toEqual({ moduleId: "a", index: 2, skipped: [] });
        // Every module that way is full: refused, naming the first one.
        const blocked = list(mod("a", [item("a1")]), full("b"), full("c"));
        expect(itemStepWithRoom(blocked, "a1", 1)).toEqual({ full: blocked.modules[1] });
        expect(itemStepWithRoom(c, "zz", 1)).toBeNull();
    });
    it("itemPlace says where an item sits, for announcements", () => {
        const p = itemPlace(sample(), "a2");
        expect([p.module.id, p.position, p.of]).toEqual(["a", 2, 2]);
        expect(itemPlace(sample(), "zz")).toBeNull();
    });
});
describe("team columns (roleColumnGroups)", () => {
    const role = (id, fn = "programs") => ({ id, displayName: id, fn, holderId: null, reportsToId: null, duties: [] });
    const teams = [{ id: "t1", name: "Leadership" }, { id: "t2", name: "Ops" }, { id: "t3", name: "Empty" }];
    it("groups roles by team in team order, with the team's tone, and Not in a team last", () => {
        const roles = [role("a"), role("b"), role("c"), role("adv", "advisor"), role("d")];
        const groups = roleColumnGroups(roles, teams, { a: "t2", b: "t1", c: "t2", adv: "t1", d: "gone" });
        expect(groups).toEqual([
            { teamId: "t1", name: "Leadership", tone: 0, roleIds: ["b"] },
            { teamId: "t2", name: "Ops", tone: 1, roleIds: ["a", "c"] },
            { teamId: null, name: "Not in a team", tone: null, roleIds: ["adv", "d"] },
        ]);
        expect(columnRoles(roles, groups).map(r => r.id)).toEqual(["b", "a", "c", "adv", "d"]);
    });
    it("cycles the six team tones by team index, and works without teams", () => {
        const many = Array.from({ length: 8 }, (_, k) => ({ id: `t${k}`, name: `T${k}` }));
        expect(roleColumnGroups([role("x")], many, { x: "t7" })[0].tone).toBe(1);
        expect(roleColumnGroups([role("x")])).toEqual([{ teamId: null, name: "Not in a team", tone: null, roleIds: ["x"] }]);
        expect(roleColumnGroups([], teams, {})).toEqual([]);
    });
    it("the seed club: Club leadership, Operations, Marketing, Finance", () => {
        const s = ensureWorkflowPresetTeams(seedDemo(undefined, "v2"));
        expect(roleColumnGroups(s.roles, s.org.workflowTeams, s.org.workflowRoleTeams).map(g => [g.name, g.tone, g.roleIds])).toEqual([
            ["Club leadership", 0, ["r-pres"]], ["Operations", 1, ["r-events", "r-sec"]], ["Marketing", 2, ["r-mkt"]], ["Finance", 3, ["r-fin"]],
        ]);
    });
});
describe("adding pasted lists", () => {
    it("addPastedCounted counts what fits in a module", () => {
        const c = list(mod("a", many("a", 3), "First 3 days"));
        const r = addPastedCounted(c, parsePastedList(`First 3 days:\n${Array.from({ length: 60 }, (_, k) => `Task ${k}`).join("\n")}`), counter());
        expect([r.requested, r.added, r.limit]).toEqual([60, 57, "module"]);
        expect(r.checklist.modules[0].items).toHaveLength(MAX_MODULE_ITEMS);
    });
    it("addPastedCounted says when the 20-module limit left a module out", () => {
        const c = list(...Array.from({ length: MAX_CHECKLIST_MODULES }, (_, k) => mod(`m${k}`, [])));
        const r = addPastedCounted(c, parsePastedList("Brand new:\nOne\nTwo"), counter());
        expect([r.requested, r.added, r.limit]).toEqual([2, 0, "modules"]);
    });
    it("addPastedCounted starts a checklist from nothing", () => {
        const r = addPastedCounted(null, parsePastedList("Read the constitution\nMeet your buddy"), counter());
        expect([r.requested, r.added, r.limit]).toEqual([2, 2, null]);
        expect(r.checklist.modules.map(m => m.title)).toEqual(["Checklist"]);
    });
});
describe("pasting several lines into a title", () => {
    const paste = (c, id, text) => pasteIntoItem(c, id, parsePastedList(text, ""), counter());
    it("puts the leading lines below the item, capped, and focuses the last one", () => {
        const r = paste(sample(), "a1", `Extra A\n${"L".repeat(150)}`);
        expect(r.checklist.modules[0].items.map(i => i.title)).toEqual(["Item a1", "Extra A", "L".repeat(MAX_ITEM_TITLE), "Item a2"]);
        expect(r.focus).toBe(r.checklist.modules[0].items[2].id);
        expect([r.requested, r.added, r.limit]).toEqual([2, 2, null]);
    });
    it("an empty title takes the first line", () => {
        const c = list(mod("a", [item("e", "")]));
        const r = paste(c, "e", "First day 3\nSecond");
        expect(r.checklist.modules[0].items.map(i => [i.id, i.title, i.when ?? null])).toEqual([["e", "First", "day3"], ["n-0", "Second", null]]);
    });
    it("Section: lines place what follows like Paste a list: an existing module by name, else a new one at the end", () => {
        const r = paste(sample(), "a1", "Extra A\nmodule b:\nExtra B\nNew section:\nExtra C");
        expect(r.checklist.modules.map(m => [m.title, m.items.map(i => i.title)])).toEqual([
            ["Module a", ["Item a1", "Extra A", "Item a2"]],
            ["Module b", ["Item b1", "Extra B"]],
            ["Module c", []],
            ["New section", ["Extra C"]],
        ]);
        expect([r.requested, r.added]).toEqual([3, 3]);
    });
    it("a paste with only a Section: part leaves the item where it is", () => {
        const r = paste(sample(), "a1", "Module c:\nOne\nTwo");
        expect(titles(r.checklist)[0]).toEqual(["a1", "a2"]);
        expect(r.checklist.modules[2].items.map(i => i.title)).toEqual(["One", "Two"]);
        expect(r.focus).toBeNull();
    });
    it("counts what a full module left out", () => {
        const c = list(mod("a", many("a", MAX_MODULE_ITEMS - 1)));
        const r = paste(c, "a0", "One\nTwo\nThree");
        expect([r.requested, r.added, r.limit]).toEqual([3, 1, "module"]);
        expect(limitNote(r)).toBe("Added 1 of 3 items: a module holds at most 60.");
    });
});
