import { beforeEach, describe, expect, it } from "vitest";
import { seedDemo, SCHEMA_VERSION } from "../data/seed";
import { starterChecklist } from "../data/checklistStarter";
import { appendLog, loadStateWithNotice, loggedReducer, reducer, STORAGE_KEY } from "../data/store";
import { seasonRecord, withSanitizedChecklists } from "../data/handoff";
import { aiSnapshot, formSnapshot } from "../lib/aiContext";
import { checklistSnapshot } from "../lib/handoverChecklist";
import { handoverBlockers, handoverSteps } from "../lib/handoverSteps";
import { act, as, handOver, incomingFor, readyToHandOver } from "./handoverHelpers";
import { normalizeTerms } from "../data/roleTerms";
/**
 * The club checklist inside the handover, W1 (docs/feedback-fix/HANDOVER_CHECKLIST_CONTRACT.md §3): naming copies the role's
 * template items, the lead or the next officer ticks them before and after the handover, saves are cleaned on load, and neither
 * the interaction log nor the AI ever sees a title. Every rule goes through the real exported reducer.
 */
const counter = () => { let n = 0; return () => `ck-${++n}`; };
/** The seed club with no season, Alex (president) viewing, and the Platypus starter as the club's template. */
const base = () => {
    const s = as({ ...seedDemo(), handoff: null, handoffRoles: [] }, "alex");
    return { ...s, org: { ...s.org, onboardingChecklist: starterChecklist(s, counter()) } };
};
const noTemplate = (s) => ({ ...s, org: { ...s.org, onboardingChecklist: undefined } });
const rec = (s, roleId = "r-fin") => s.handoffRoles.find(r => r.roleId === roleId);
const nameTaylor = (s, roleId = "r-fin") => act(s, { kind: "setIncoming", roleId, successor: { kind: "new", name: "Taylor Example" } });
const tick = (s, itemId, done = true, roleId = "r-fin") => act(s, { kind: "checklistTick", roleId, itemId, done });
/** The same club with Vera Example as vice president (with her role term, as the store keeps it), as in handoverReducer.test.ts. */
function withVp(s = base()) {
    const jordan = s.people.find(p => p.id === "jordan");
    return normalizeTerms({
        ...s,
        roles: [...s.roles, { id: "r-vp", displayName: "Vice President", fn: "vice_president", holderId: "vera", reportsToId: "r-pres" }],
        people: [...s.people, { ...jordan, id: "vera", name: "Vera Example", email: "vera.example@example.org", roleId: "r-vp" }],
    });
}
/** Every title and module name of the club's template: none of them may reach the log or the AI. */
const textsOf = (c) => [...new Set(c.modules.flatMap(m => [m.title, ...m.items.map(i => i.title)]))];
describe("naming the next officer copies the role's checklist", () => {
    it("copies the role's template items in order, none ticked, in the same action", () => {
        const s = base();
        const named = nameTaylor(s);
        const list = rec(named).checklist;
        expect(list).toEqual(checklistSnapshot(s, "r-fin"));
        expect(list.length).toBe(15);
        expect(list.every(i => !i.doneOn && !i.doneBy)).toBe(true);
        // Someone already in the club gets the same copy.
        expect(rec(act(s, { kind: "setIncoming", roleId: "r-fin", successor: { kind: "existing", personId: "jordan" } })).checklist).toEqual(list);
        // Another role gets its own items.
        const riley = act(named, { kind: "setIncoming", roleId: "r-mkt", successor: { kind: "new", name: "Riley Example" } });
        expect(rec(riley, "r-mkt").checklist).toEqual(checklistSnapshot(s, "r-mkt"));
        expect(rec(riley, "r-mkt").checklist).not.toEqual(list);
    });
    it("is a copy: editing the template later does not change the handover", () => {
        const named = nameTaylor(base());
        const before = rec(named).checklist;
        const edited = { ...named, org: { ...named.org, onboardingChecklist: { ...named.org.onboardingChecklist, modules: named.org.onboardingChecklist.modules.slice(0, 1) } } };
        const after = tick(edited, before[0].id);
        expect(rec(after).checklist.map(i => i.id)).toEqual(before.map(i => i.id));
        expect(rec(after).checklist[0].title).toBe(before[0].title);
    });
    it("leaves the field absent without a template, or when the template gives the role nothing", () => {
        const bare = nameTaylor(noTemplate(base()));
        expect(rec(bare).incomingId).toBeTruthy();
        expect("checklist" in rec(bare)).toBe(false);
        const s = base();
        const others = { ...s.org.onboardingChecklist, modules: s.org.onboardingChecklist.modules.map(m => ({ ...m, items: m.items.filter(i => !i.everyone && !i.roleIds.includes("r-fin")) })) };
        const elsewhere = { ...s, org: { ...s.org, onboardingChecklist: others } };
        expect(checklistSnapshot(elsewhere, "r-fin")).toEqual([]);
        expect("checklist" in rec(nameTaylor(elsewhere))).toBe(false);
    });
    it("a refused naming changes nothing", () => {
        const s = base();
        // Not the lead; naming oneself; an unknown person.
        const asJordan = as(s, "jordan");
        expect(nameTaylor(asJordan)).toBe(asJordan);
        expect(act(s, { kind: "setIncoming", roleId: "r-fin", successor: { kind: "existing", personId: "alex" } })).toBe(s);
        expect(act(s, { kind: "setIncoming", roleId: "r-fin", successor: { kind: "existing", personId: "nobody" } })).toBe(s);
        // A second naming while someone is named is refused and keeps the first copy.
        const named = nameTaylor(s);
        expect(act(named, { kind: "setIncoming", roleId: "r-fin", successor: { kind: "existing", personId: "jordan" } })).toBe(named);
    });
    it("clearIncoming removes the checklist; the next naming copies the template again", () => {
        const named = tick(nameTaylor(base()), "ck-2");
        expect(rec(named).checklist.some(i => i.doneOn)).toBe(true);
        const cleared = act(named, { kind: "clearIncoming", roleId: "r-fin" });
        expect(rec(cleared).incomingId).toBeNull();
        expect("checklist" in rec(cleared)).toBe(false);
        // Not the lead: refused, the list stays.
        const refused = as(named, "jordan");
        expect(act(refused, { kind: "clearIncoming", roleId: "r-fin" })).toBe(refused);
        const again = act(cleared, { kind: "setIncoming", roleId: "r-fin", successor: { kind: "existing", personId: "jordan" } });
        expect(rec(again).checklist).toEqual(checklistSnapshot(again, "r-fin"));
        expect(rec(again).checklist.every(i => !i.doneOn)).toBe(true);
    });
});
describe("checklistAdd: the lead copies the template into a handover named before it had items", () => {
    const namedBare = () => {
        const s = nameTaylor(noTemplate(base()));
        return { ...s, org: { ...s.org, onboardingChecklist: base().org.onboardingChecklist } };
    };
    it("copies the snapshot for the lead", () => {
        const s = namedBare();
        expect("checklist" in rec(s)).toBe(false);
        const added = act(s, { kind: "checklistAdd", roleId: "r-fin" });
        expect(rec(added).checklist).toEqual(checklistSnapshot(s, "r-fin"));
    });
    it("is refused for anyone but the lead, once a list exists, after the handover, without template items, or with nobody named", () => {
        const s = namedBare();
        const add = (x) => act(x, { kind: "checklistAdd", roleId: "r-fin" });
        for (const viewer of [incomingFor(s, "r-fin"), "maya", "jordan", "sam"]) {
            const v = as(s, viewer);
            expect(add(v), viewer).toBe(v);
        }
        const added = add(s);
        expect(add(added)).toBe(added);
        const noItems = noTemplate(s);
        expect(add(noItems)).toBe(noItems);
        const done = handOver(noTemplate(s), "r-fin");
        const doneWithTemplate = { ...done, org: { ...done.org, onboardingChecklist: base().org.onboardingChecklist } };
        expect(rec(doneWithTemplate).completed).toBe(true);
        expect(add(doneWithTemplate)).toBe(doneWithTemplate);
        // A record with nobody named (the round started, nobody named yet).
        const open = act(base(), { kind: "startRole", roleId: "r-fin" });
        expect(rec(open).incomingId).toBeNull();
        expect(add(open)).toBe(open);
        // No record for the role at all.
        const none = base();
        expect(add(none)).toBe(none);
    });
});
describe("checklistTick", () => {
    it("the lead and the next officer tick and untick, each tick recording who and when", () => {
        const s = nameTaylor(base());
        const taylor = incomingFor(s, "r-fin");
        const [first, second] = rec(s).checklist;
        const byLead = tick(s, first.id);
        expect(rec(byLead).checklist[0]).toEqual({ ...first, doneOn: s.today, doneBy: "alex" });
        const byNext = tick(as(byLead, taylor), second.id);
        expect(rec(byNext).checklist[1]).toEqual({ ...second, doneOn: s.today, doneBy: taylor });
        // Unticking removes both fields; the rest of the list is untouched.
        const unticked = tick(byNext, first.id, false);
        expect(rec(unticked).checklist[0]).toEqual(first);
        expect(Object.keys(rec(unticked).checklist[0]).sort()).toEqual(["id", "module", "title", "when"]);
        expect(rec(unticked).checklist.slice(1)).toEqual(rec(byNext).checklist.slice(1));
        // Everything outside the list stays as it was.
        const { checklist: _a, ...restBefore } = rec(s);
        const { checklist: _b, ...restAfter } = rec(byLead);
        expect(restAfter).toEqual(restBefore);
        expect(byLead.nodes).toBe(s.nodes);
    });
    it("is refused for the outgoing officer and everyone else, for an unknown item and for another role's record", () => {
        const s = nameTaylor(base());
        const id = rec(s).checklist[0].id;
        for (const viewer of ["maya", "jordan", "sam", "priya"]) {
            const v = as(s, viewer);
            expect(tick(v, id), viewer).toBe(v);
        }
        expect(tick(s, "ck-missing")).toBe(s);
        expect(tick(s, id, true, "r-mkt")).toBe(s);
        expect(tick(s, id, true, "r-nowhere")).toBe(s);
        // A handover with no checklist has nothing to tick.
        const bare = nameTaylor(noTemplate(base()));
        expect(tick(bare, id)).toBe(bare);
    });
    it("returns the same state when the item is already in that state, or done is not a boolean", () => {
        const s = nameTaylor(base());
        const id = rec(s).checklist[0].id;
        expect(tick(s, id, false)).toBe(s);
        const ticked = tick(s, id);
        expect(tick(ticked, id)).toBe(ticked);
        expect(tick(as(ticked, incomingFor(s, "r-fin")), id).handoffRoles).toBe(ticked.handoffRoles);
        const odd = act(s, { kind: "checklistTick", roleId: "r-fin", itemId: id, done: "yes" });
        expect(odd).toBe(s);
    });
    it("never blocks a step or the handover, and still works after it", () => {
        const named = nameTaylor(base());
        const taylor = incomingFor(named, "r-fin");
        const ready = readyToHandOver(named, "r-fin");
        const withoutList = { ...ready, handoffRoles: ready.handoffRoles.map(h => { if (h.roleId !== "r-fin")
                return h; const { checklist: _c, ...rest } = h; return rest; }) };
        expect(handoverBlockers(ready, "r-fin")).toEqual(handoverBlockers(withoutList, "r-fin"));
        expect(handoverBlockers(ready, "r-fin")).toEqual([]);
        expect(handoverSteps(ready, "r-fin")).toEqual(handoverSteps(withoutList, "r-fin"));
        // Every item open, and the handover goes through.
        const done = act(ready, { kind: "complete", roleId: "r-fin" });
        expect(rec(done).completed).toBe(true);
        expect(rec(done).incomingId).toBe(taylor);
        expect(rec(done).checklist).toEqual(rec(named).checklist);
        // After the handover: the next officer (now the Treasurer) and the lead may still tick; the former officer may not.
        const items = rec(done).checklist;
        const byNew = tick(as(done, taylor), items[0].id);
        expect(rec(byNew).checklist[0]).toMatchObject({ doneOn: done.today, doneBy: taylor });
        const byLead = tick(as(byNew, "alex"), items[1].id);
        expect(rec(byLead).checklist[1]).toMatchObject({ doneOn: done.today, doneBy: "alex" });
        const former = as(byLead, "maya");
        expect(tick(former, items[2].id)).toBe(former);
        expect(rec(tick(byLead, items[0].id, false)).checklist[0]).toEqual(items[0]);
    });
    it("a new round starts without a checklist; the finished round keeps its list in handoffHistory", () => {
        const named = nameTaylor(base());
        const done = handOver(named, "r-fin");
        const ticked = tick(done, rec(done).checklist[0].id);
        const next = act(as(ticked, "alex"), { kind: "startRole", roleId: "r-fin" });
        expect(rec(next).completed).toBe(false);
        expect("checklist" in rec(next)).toBe(false);
        const kept = (next.handoffHistory ?? []).filter(h => h.roleId === "r-fin");
        expect(kept).toHaveLength(1);
        expect(kept[0].checklist).toEqual(rec(ticked).checklist);
        // The next naming copies the template afresh, nothing ticked.
        const renamed = act(next, { kind: "setIncoming", roleId: "r-fin", successor: { kind: "existing", personId: "jordan" } });
        expect(rec(renamed).checklist.every(i => !i.doneOn)).toBe(true);
    });
    it("a role left open and reopened starts its new round without a checklist", () => {
        const s = base();
        const left = act(s, { kind: "complete", roleId: "r-fin", successor: { kind: "vacant" } });
        expect(rec(left).completed).toBe(true);
        // An old save could carry a list on the left-open record; the reopened round drops it.
        const stale = { ...left, handoffRoles: left.handoffRoles.map(h => h.roleId === "r-fin" ? { ...h, checklist: checklistSnapshot(s, "r-fin") } : h) };
        const reopened = act(stale, { kind: "startRole", roleId: "r-fin" });
        expect(rec(reopened).completed).toBe(false);
        expect("checklist" in rec(reopened)).toBe(false);
    });
});
describe("the President role: the lead ticks (amendment 7a), the outgoing president only when leading", () => {
    const presidentOf = (s) => s.roles.find(r => r.fn === "president").holderId;
    it("the vice president named next president: the president leads and ticks, the vice president ticks, others are refused", () => {
        const s = withVp();
        // Only the president may name the vice president; doing so makes the president the lead (nobody leads their own handover).
        const named = act(s, { kind: "setIncoming", roleId: "r-pres", successor: { kind: "existing", personId: "vera" } });
        expect(rec(named, "r-pres").incomingId).toBe("vera");
        const items = rec(named, "r-pres").checklist;
        expect(items.length).toBeGreaterThan(1);
        const byPresident = tick(named, items[0].id, true, "r-pres");
        expect(rec(byPresident, "r-pres").checklist[0]).toEqual({ ...items[0], doneOn: s.today, doneBy: "alex" });
        const byVp = tick(as(byPresident, "vera"), items[1].id, true, "r-pres");
        expect(rec(byVp, "r-pres").checklist[1]).toEqual({ ...items[1], doneOn: s.today, doneBy: "vera" });
        for (const viewer of ["maya", "jordan", "sam", "priya"]) {
            const v = as(byVp, viewer);
            expect(tick(v, items[2].id, true, "r-pres"), viewer).toBe(v);
        }
    });
    it("someone else named next president: the vice president (lead) and the next officer tick; the outgoing president and others are refused", () => {
        const s = as(withVp(), "vera");
        const named = act(s, { kind: "setIncoming", roleId: "r-pres", successor: { kind: "new", name: "Pat Example" } });
        const pat = incomingFor(named, "r-pres");
        expect(pat).toBeTruthy();
        const items = rec(named, "r-pres").checklist;
        const byVp = tick(named, items[0].id, true, "r-pres");
        expect(rec(byVp, "r-pres").checklist[0]).toMatchObject({ doneOn: s.today, doneBy: "vera" });
        const byPat = tick(as(byVp, pat), items[1].id, true, "r-pres");
        expect(rec(byPat, "r-pres").checklist[1]).toMatchObject({ doneOn: s.today, doneBy: pat });
        for (const viewer of ["alex", "maya", "jordan", "sam"]) {
            const v = as(byPat, viewer);
            expect(tick(v, items[2].id, true, "r-pres"), viewer).toBe(v);
        }
    });
    it("after the President handover, a finished Treasurer list is ticked by the new president as lead and by its next officer, not by the former president", () => {
        const treasurerDone = handOver(withVp(), "r-fin");
        const taylor = rec(treasurerDone).incomingId;
        expect(rec(treasurerDone).completed).toBe(true);
        const items = rec(treasurerDone).checklist;
        const presidentDone = handOver(as(treasurerDone, "vera"), "r-pres", { kind: "new", name: "Pat Example" });
        expect(rec(presidentDone, "r-pres").completed).toBe(true);
        const pat = presidentOf(presidentDone);
        expect(presidentDone.people.find(p => p.id === pat).name).toBe("Pat Example");
        const byPat = tick(as(presidentDone, pat), items[0].id);
        expect(rec(byPat).checklist[0]).toMatchObject({ doneOn: presidentDone.today, doneBy: pat });
        const byTaylor = tick(as(byPat, taylor), items[1].id);
        expect(rec(byTaylor).checklist[1]).toMatchObject({ doneOn: presidentDone.today, doneBy: taylor });
        const former = as(byTaylor, "alex");
        expect(tick(former, items[2].id)).toBe(former);
        expect(tick(former, items[0].id, false)).toBe(former);
    });
});
describe("saved checklists are cleaned on load, reset and import", () => {
    beforeEach(() => window.localStorage.clear());
    const good = [
        { id: "ck-1", title: "Join the officer group chat", module: "First 3 days", when: "day3", doneOn: "2026-11-30", doneBy: "alex" },
        { id: "ck-2", title: "Meet your buddy", module: "First 3 days", when: "day3" },
    ];
    /** A save with the given checklists on the open records (in order) and on one history record. */
    const saved = (lists, history) => {
        const s = nameTaylor(base());
        const roleIds = ["r-fin", "r-mkt", "r-sec"];
        const records = lists.map((list, i) => ({ ...(i === 0 ? rec(s) : seasonRecord(s.roles.find(r => r.id === roleIds[i]))), checklist: list }));
        return { ...s, handoffRoles: records, ...(history !== undefined ? { handoffHistory: [{ ...rec(s), completed: true, season: null, checklist: history }] } : {}) };
    };
    it("keeps good saves as the same object, and saves with no checklist too", () => {
        const s = saved([good], good);
        expect(withSanitizedChecklists(s)).toBe(s);
        const plain = noTemplate(base());
        expect(withSanitizedChecklists(plain)).toBe(plain);
        const named = nameTaylor(plain);
        expect(withSanitizedChecklists(named)).toBe(named);
    });
    it("fixes bad saves: not a list or nothing valid becomes absent, bad items go, a bad day drops its person", () => {
        const s = saved(["junk", [], [{ id: "ck-1", title: "  Join   chat ", module: "M", when: "day1", doneOn: "2026-13-40", doneBy: "alex" }, { id: "ck-1", title: "Again", module: "M", when: "day1" }, { id: "x", title: "X", module: "M", when: "soon" }]], [null, { title: "no id", when: "day1" }]);
        const out = withSanitizedChecklists(s);
        expect(out).not.toBe(s);
        expect("checklist" in out.handoffRoles[0]).toBe(false);
        expect("checklist" in out.handoffRoles[1]).toBe(false);
        expect(out.handoffRoles[2].checklist).toEqual([{ id: "ck-1", title: "Join chat", module: "M", when: "day1" }]);
        expect("checklist" in out.handoffHistory[0]).toBe(false);
        // Everything else as it was.
        const strip = (h) => { const { checklist: _c, ...rest } = h; return rest; };
        expect(out.handoffRoles.map(strip)).toEqual(s.handoffRoles.map(strip));
        expect(out.nodes).toBe(s.nodes);
    });
    it("runs when a save is loaded, with no schema change, and leaves a good save equal", () => {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...saved([[...good, { id: "bad" }]], "x"), schemaVersion: SCHEMA_VERSION }));
        const { state, notice } = loadStateWithNotice();
        expect(notice).toBeNull();
        expect(state.schemaVersion).toBe(SCHEMA_VERSION);
        expect(state.handoffRoles[0].checklist).toEqual(good);
        expect("checklist" in state.handoffHistory[0]).toBe(false);
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...saved([good], good), schemaVersion: SCHEMA_VERSION }));
        const again = loadStateWithNotice().state;
        expect(again.handoffRoles[0].checklist).toEqual(good);
        expect(again.handoffHistory[0].checklist).toEqual(good);
    });
    it("runs on import (replace)", () => {
        const imported = reducer(base(), { type: "replace", state: saved([42, good]) });
        expect("checklist" in imported.handoffRoles[0]).toBe(false);
        expect(imported.handoffRoles[1].checklist).toEqual(good);
    });
});
describe("the interaction log and the AI never see the checklist's text", () => {
    it("logs checklistTick with roleId, itemId and done, before { done }; checklistAdd with roleId only", () => {
        const s = nameTaylor(base());
        const id = rec(s).checklist[0].id;
        const titles = textsOf(s.org.onboardingChecklist);
        let root = { app: s, log: [] };
        const run = (action, viewer = "alex") => { root = loggedReducer({ ...root, app: as(root.app, viewer) }, { action: { type: "handoffAction", action }, at: 1800000000000 + root.log.length }); };
        run({ kind: "checklistTick", roleId: "r-fin", itemId: id, done: true });
        run({ kind: "checklistTick", roleId: "r-fin", itemId: id, done: false });
        run({ kind: "checklistTick", roleId: "r-fin", itemId: id, done: false });
        run({ kind: "checklistTick", roleId: "r-fin", itemId: id, done: true }, "maya");
        const [on, off, again, refused] = root.log;
        expect(on).toMatchObject({ type: "handoffAction", payload: { action: { kind: "checklistTick", roleId: "r-fin", itemId: id, done: true } }, before: { done: false }, applied: true });
        expect(off).toMatchObject({ payload: { action: { kind: "checklistTick", roleId: "r-fin", itemId: id, done: false } }, before: { done: true }, applied: true });
        expect(again).toMatchObject({ before: { done: false }, applied: false });
        expect(refused).toMatchObject({ actor: "maya", applied: false });
        expect(on.payload).toEqual({ action: { kind: "checklistTick", roleId: "r-fin", itemId: id, done: true } });
        // A tick on an unknown item has no `before`.
        run({ kind: "checklistTick", roleId: "r-fin", itemId: "ck-missing", done: true });
        expect(root.log.at(-1)).not.toHaveProperty("before");
        // checklistAdd: roleId only, no before.
        const bare = nameTaylor(noTemplate(base()));
        const added = appendLog([], bare, reducer(bare, { type: "handoffAction", action: { kind: "checklistAdd", roleId: "r-fin" } }), { type: "handoffAction", action: { kind: "checklistAdd", roleId: "r-fin" } }, 1)[0];
        expect(added.payload).toEqual({ action: { kind: "checklistAdd", roleId: "r-fin" } });
        expect(added).not.toHaveProperty("before");
        // Extra fields a screen might pass never reach the log either.
        const extra = appendLog([], s, s, { type: "handoffAction", action: { kind: "checklistTick", roleId: "r-fin", itemId: id, done: true, title: titles[1] } }, 2)[0];
        expect(extra.payload).toEqual({ action: { kind: "checklistTick", roleId: "r-fin", itemId: id, done: true } });
        const text = JSON.stringify([...root.log, added, extra]);
        for (const t of titles)
            expect(text).not.toContain(t);
        // Nor the activity record.
        const activity = JSON.stringify(root.app.activity ?? null);
        for (const t of titles)
            expect(activity).not.toContain(t);
    });
    it("a handover with a ticked checklist sends no checklist title, tick or count to the AI", () => {
        const named = nameTaylor(base());
        const items = rec(named).checklist;
        const ticked = tick(tick(named, items[0].id), items[1].id);
        expect(rec(ticked).checklist.filter(i => i.doneOn)).toHaveLength(2);
        const without = { ...ticked, handoffRoles: ticked.handoffRoles.map(h => { const { checklist: _c, ...rest } = h; return rest; }) };
        const titles = [...new Set(items.flatMap(i => [i.title, i.module]))];
        const taylor = incomingFor(named, "r-fin");
        for (const viewer of ["alex", taylor, "maya", "jordan"]) {
            const a = aiSnapshot(as(ticked, viewer)), b = aiSnapshot(as(without, viewer));
            expect(JSON.stringify(a), viewer).toBe(JSON.stringify(b));
            expect(JSON.stringify(formSnapshot(a))).toBe(JSON.stringify(formSnapshot(b)));
            const text = JSON.stringify(a);
            for (const t of titles)
                expect(text, `${viewer}: ${t}`).not.toContain(t);
            expect(text).not.toMatch(/"doneOn"|"doneBy"|\b2\/15\b|2 of 15/);
        }
        // After the handover too.
        const done = handOver(ticked, "r-fin");
        const doneWithout = { ...done, handoffRoles: done.handoffRoles.map(h => { const { checklist: _c, ...rest } = h; return rest; }) };
        expect(JSON.stringify(aiSnapshot(done))).toBe(JSON.stringify(aiSnapshot(doneWithout)));
    });
});
