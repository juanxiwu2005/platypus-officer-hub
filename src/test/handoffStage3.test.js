import { beforeEach, describe, expect, it } from "vitest";
import { SCHEMA_VERSION, seedDemo } from "../data/seed";
import { loadStateWithNotice, reducer, STORAGE_KEY } from "../data/store";
import { clubDraft, validateClub } from "../data/settings";
import { isOfficer, officers } from "../data/permissions";
import { normalizeTerms } from "../data/roleTerms";
import { claimTask } from "../data/taskWorkflow";
import { handbookSources, WEEK_ONE } from "../lib/handbook";
import { act, as, oldSeason, readyToHandOver, withRecord } from "./handoverHelpers";
/** Handoff stage 3 (docs/HANDOFF_EXECUTION_PLAN.md §5): people and role terms are separate; the next officer exists before the handover (B3). */
const record = (s, roleId) => s.handoffRoles.find(r => r.roleId === roleId);
const holder = (s, roleId) => s.roles.find(r => r.id === roleId).holderId;
const terms = (s, roleId) => s.roleTerms.filter(t => t.roleId === roleId);
function season() {
    return oldSeason({ ...seedDemo(), handoff: null, handoffRoles: [] });
}
const name = (s, roleId, succ) => act(as(s, "alex"), { kind: "setIncoming", roleId, successor: succ });
/**
 * Confirm the handover (five steps). With a successor: name them, then steps 2–4. Without: the one already named does steps 2–4.
 * "vacant" leaves the role open, with no steps.
 */
const finish = (s, roleId, successor) => successor?.kind === "vacant"
    ? act(as(s, "alex"), { kind: "complete", roleId, successor })
    : act(readyToHandOver(as(s, "alex"), roleId, successor), { kind: "complete", roleId });
describe("role terms follow who holds what", () => {
    it("the seed club has one active term per officer, and normalizing again changes nothing", () => {
        const s = seedDemo();
        expect(s.roleTerms.filter(t => t.status === "active").map(t => `${t.roleId}:${t.personId}`).sort()).toEqual(s.roles.map(r => `${r.id}:${r.holderId}`).sort());
        expect(normalizeTerms(s)).toBe(s);
    });
    it("a handoff ends the old term and starts the new one, with the season on both", () => {
        const s = finish(season(), "r-fin", { kind: "new", name: "Taylor Example" });
        const now = holder(s, "r-fin");
        const t = terms(s, "r-fin");
        expect(t.find(x => x.personId === "maya")).toMatchObject({ status: "former", to: s.today });
        expect(t.find(x => x.personId === now)).toMatchObject({ status: "active", from: s.today, to: null, handoffId: s.handoff.id });
        expect(t.filter(x => x.status === "active")).toHaveLength(1);
    });
    it("an older save without terms loads with them: active for every holder, former for someone who already left", () => {
        window.localStorage.clear();
        const done = finish(season(), "r-fin", { kind: "new", name: "Taylor Example" });
        const { roleTerms: _gone, ...old } = { ...done, schemaVersion: SCHEMA_VERSION - 1 };
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(old));
        const { state, notice } = loadStateWithNotice();
        expect(notice).toBeNull();
        expect(state.schemaVersion).toBe(SCHEMA_VERSION);
        expect(state.roleTerms.filter(t => t.status === "active")).toHaveLength(state.roles.length);
        expect(state.roleTerms.find(t => t.personId === "maya")).toMatchObject({ status: "former", from: null });
        expect(state.people.map(p => p.id)).toEqual(done.people.map(p => p.id)); // nobody lost or duplicated
    });
});
describe("the next officer exists before the handover (B3)", () => {
    beforeEach(() => window.localStorage.clear());
    it("naming a new person creates them now: not an officer, not in officer lists, with an incoming term", () => {
        const s = name(season(), "r-fin", { kind: "new", name: "Taylor Example" });
        const p = s.people.find(x => x.name === "Taylor Example");
        expect(p).toMatchObject({ incomingFor: "r-fin", roleId: "r-fin" });
        expect(p.email).toMatch(/@example\.org$/);
        expect(record(s, "r-fin")).toMatchObject({ incomingId: p.id, completed: false });
        expect(holder(s, "r-fin")).toBe("maya"); // Maya still holds the role
        expect(isOfficer(p)).toBe(false);
        expect(officers(s).some(x => x.id === p.id)).toBe(false);
        expect(terms(s, "r-fin").find(t => t.personId === p.id)).toMatchObject({ status: "incoming", from: s.today, handoffId: s.handoff.id });
        expect(terms(s, "r-fin").find(t => t.personId === "maya").status).toBe("active");
    });
    it("Settings still validate and save while someone is waiting to take a role", () => {
        const s = name(season(), "r-fin", { kind: "new", name: "Taylor Example" });
        expect(validateClub(clubDraft(s))).toBeNull();
        const draft = clubDraft(s);
        draft.name = "Renamed";
        expect(reducer(s, { type: "saveClubSettings", draft, defaults: s.org.settings }).org.name).toBe("Renamed");
    });
    it("the next officer can read but not change: no role rights, cannot touch the old holder's tasks", () => {
        let s = name(season(), "r-fin", { kind: "new", name: "Taylor Example" });
        const taylor = s.people.find(x => x.name === "Taylor Example").id;
        const task = s.nodes.find(n => n.ownerId === "maya" && n.status !== "done");
        s = as(s, taylor);
        expect(reducer(s, { type: "updateNode", id: task.id, patch: { title: "Changed" } })).toEqual(s);
        expect(reducer(s, { type: "moveTask", nodeId: task.id, status: "done" })).toEqual(s);
        expect(claimTask(s, task.id, taylor)).toBe(s);
        expect(act(s, { kind: "complete", roleId: "r-fin" })).toEqual(s);
        expect(act(s, { kind: "meetDone", roleId: "r-fin" })).toEqual(s);
        expect(handbookSources(s, "r-fin").length).toBeGreaterThan(0); // the handbook and the open tasks are readable
    });
    it("Finish uses the named person: one active term, the waiting mark is gone, the tasks are theirs", () => {
        let s = name(season(), "r-fin", { kind: "new", name: "Taylor Example" });
        const taylor = s.people.find(x => x.name === "Taylor Example").id;
        const open = s.nodes.filter(n => n.ownerId === "maya" && n.status !== "done");
        s = finish(s, "r-fin");
        expect(holder(s, "r-fin")).toBe(taylor);
        expect(s.people.find(x => x.id === taylor).incomingFor).toBeUndefined();
        expect(isOfficer(s.people.find(x => x.id === taylor))).toBe(true);
        expect(terms(s, "r-fin").filter(t => t.personId === taylor)).toHaveLength(1);
        expect(terms(s, "r-fin").find(t => t.personId === taylor)).toMatchObject({ status: "active", from: s.today });
        for (const n of open)
            expect(s.nodes.find(x => x.id === n.id)).toMatchObject({ ownerId: taylor, status: n.status });
        expect(validateClub(clubDraft(s))).toBeNull();
    });
    it("naming someone already in the club (Sam) leaves Sam an officer until the handover", () => {
        let s = name(season(), "r-fin", { kind: "existing", personId: "sam" });
        expect(record(s, "r-fin").incomingId).toBe("sam");
        expect(isOfficer(s.people.find(x => x.id === "sam"))).toBe(true);
        expect(holder(s, "r-mkt")).toBe("sam");
        expect(terms(s, "r-fin").find(t => t.personId === "sam").status).toBe("incoming");
        s = finish(s, "r-fin");
        expect(holder(s, "r-fin")).toBe("sam");
        expect(holder(s, "r-mkt")).toBeNull();
        expect(terms(s, "r-fin").find(t => t.personId === "sam").status).toBe("active");
        expect(terms(s, "r-mkt").find(t => t.personId === "sam")).toMatchObject({ status: "former", to: s.today });
    });
    it("changing the choice removes the unused new person and their term", () => {
        let s = name(season(), "r-fin", { kind: "new", name: "Taylor Example" });
        s = act(as(s, "alex"), { kind: "clearIncoming", roleId: "r-fin" });
        expect(record(s, "r-fin").incomingId).toBeNull();
        expect(s.people.some(x => x.name === "Taylor Example")).toBe(false);
        expect(s.roleTerms.some(t => t.status === "incoming")).toBe(false);
        s = name(s, "r-fin", { kind: "new", name: "Riley Example" });
        expect(s.people.filter(x => x.incomingFor).map(x => x.name)).toEqual(["Riley Example"]);
    });
    it("a second one cannot be named over the first, and a named role cannot take another successor at Finish", () => {
        const s = name(season(), "r-fin", { kind: "new", name: "Taylor Example" });
        expect(name(s, "r-fin", { kind: "new", name: "Riley Example" })).toEqual(s);
        const ready = readyToHandOver(s, "r-fin");
        expect(act(ready, { kind: "complete", roleId: "r-fin", successor: { kind: "new", name: "Riley Example" } })).toEqual(ready);
        expect(act(ready, { kind: "complete", roleId: "r-fin", successor: { kind: "vacant" } })).toEqual(ready);
    });
    it("refuses: the president, the current holder, an unknown person, a repeated name, and anyone but the president", () => {
        const s = as(season(), "alex");
        expect(name(s, "r-fin", { kind: "existing", personId: "alex" })).toEqual(s);
        expect(name(s, "r-fin", { kind: "existing", personId: "maya" })).toEqual(s);
        expect(name(s, "r-fin", { kind: "existing", personId: "nobody" })).toEqual(s);
        expect(name(s, "r-fin", { kind: "new", name: s.people.find(p => p.id === "sam").name.toUpperCase() })).toEqual(s);
        expect(name(s, "r-fin", { kind: "new", name: "  " })).toEqual(s);
        const byMaya = act(as(s, "maya"), { kind: "setIncoming", roleId: "r-fin", successor: { kind: "new", name: "Taylor Example" } });
        expect(byMaya).toEqual(as(s, "maya"));
    });
    it("starting a new round for the role drops a successor that was named for the old one", () => {
        let s = finish(season(), "r-fin", { kind: "new", name: "Taylor Example" });
        s = act(as(s, "alex"), { kind: "startRole", roleId: "r-fin" });
        s = name(s, "r-fin", { kind: "new", name: "Riley Example" });
        expect(s.people.filter(p => p.incomingFor)).toHaveLength(1);
        s = { ...s, handoffRoles: s.handoffRoles.map(h => h.roleId === "r-fin" ? { ...h, incomingId: null } : h) };
        s = normalizeTerms(s);
        expect(s.people.some(p => p.name === "Riley Example")).toBe(false);
    });
});
describe("the first-week list left the flow; old ticks stay (contract decision 3)", () => {
    it("old data: a saved approved handbook and ticked first-week items survive the five-step handover unchanged", () => {
        const old = withRecord(season(), "r-fin", { approved: true, confirmed: true, checks: [WEEK_ONE[0].id] });
        const done = finish(name(old, "r-fin", { kind: "new", name: "Taylor Example" }), "r-fin");
        expect(record(done, "r-fin")).toMatchObject({ completed: true, approved: true, confirmed: true, checks: [WEEK_ONE[0].id] });
    });
    it("the handover itself no longer waits for the checklist (or the handbook)", () => {
        const s = season();
        expect(record(s, "r-fin").checks).toEqual([]);
        expect(record(finish(s, "r-fin", { kind: "new", name: "Taylor Example" }), "r-fin").completed).toBe(true);
    });
});
