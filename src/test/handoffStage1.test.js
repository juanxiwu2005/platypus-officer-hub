import { describe, expect, it } from "vitest";
import { seedDemo } from "../data/seed";
import { reducer } from "../data/store";
import { clubDraft, validateClub } from "../data/settings";
import { officers } from "../data/permissions";
import { aiSnapshot } from "../lib/aiContext";
import { commandContext } from "../lib/commands";
import { handoverSteps } from "../lib/handoverSteps";
import { handOver, oldSeason } from "./handoverHelpers";
/** Handoff stage 1 (docs/HANDOFF_EXECUTION_PLAN.md §3): bugs B1, B4 and B6 from docs/HANDOFF_REDESIGN_PLAN.md. */
/** The seed club with a fresh club-wide season (the saved shape of the removed season start), so the tests don't depend on the sample season. */
function season() {
    return oldSeason({ ...seedDemo(), handoff: null, handoffRoles: [] });
}
/** Treasurer (Maya) handed to a new fictional officer through the five steps (the handbook is no longer part of it). */
function handedOver(name = "Taylor Example", prep = s => s) {
    return handOver(prep(season()), "r-fin", { kind: "new", name });
}
describe("B1: the club keeps working after a role handoff", () => {
    it("Settings still validate and save after a handoff", () => {
        const s = handedOver();
        expect(s.handoffRoles.find(r => r.roleId === "r-fin")?.completed).toBe(true);
        expect(validateClub(clubDraft(s))).toBeNull();
        const draft = clubDraft(s);
        draft.name = "Renamed Club";
        const saved = reducer(s, { type: "saveClubSettings", draft, defaults: s.org.settings });
        expect(saved.org.name).toBe("Renamed Club");
    });
    it("the new officer gets a valid, distinct example.org email", () => {
        const s = handedOver();
        const incoming = s.people.find(p => p.id === s.roles.find(r => r.id === "r-fin").holderId);
        expect(incoming.email).toMatch(/^[^\s@]+@example\.org$/i);
        expect(s.people.filter(p => p.email.toLowerCase() === incoming.email.toLowerCase())).toHaveLength(1);
    });
    it("an email already in use gets a numbered one instead", () => {
        const s = handedOver("Taylor Example", prep => ({ ...prep, people: prep.people.map(p => p.id === "jordan" ? { ...p, email: "taylor.example@example.org" } : p) }));
        const incoming = s.people.find(p => p.id === s.roles.find(r => r.id === "r-fin").holderId);
        expect(incoming.email).toBe("taylor.example.2@example.org");
        expect(validateClub(clubDraft(s))).toBeNull();
    });
    it("the outgoing officer becomes a former officer: kept for history, out of officer lists and AI assignment", () => {
        const s = handedOver();
        const maya = s.people.find(p => p.id === "maya");
        expect(maya.leftOn).toBe(s.today);
        expect(officers(s).some(p => p.id === "maya")).toBe(false);
        expect(commandContext(s).people.some(p => p.id === "maya")).toBe(false);
        expect(aiSnapshot(s).people.some(p => p.id === "maya")).toBe(false);
        // History stays: Maya's finished tasks still name her.
        expect(s.nodes.some(n => n.ownerId === "maya" && n.status === "done")).toBe(seedDemo().nodes.some(n => n.ownerId === "maya" && n.status === "done"));
        expect(s.contributions).toEqual(handedOver().contributions);
    });
    it("the new officer is not a former officer, even though their profile was copied from the outgoing one", () => {
        const s = handedOver();
        const incoming = s.people.find(p => p.id === s.roles.find(r => r.id === "r-fin").holderId);
        expect(incoming.leftOn).toBeUndefined();
        expect(officers(s).some(p => p.id === incoming.id)).toBe(true);
    });
    it("the officer limit counts current officers only", () => {
        const s = handedOver();
        expect(s.people.length).toBe(officers(s).length + 1);
        expect(validateClub(clubDraft(s))).toBeNull();
    });
});
describe("B4: a role added during an open season joins it", () => {
    it("adding a role in Settings gives it a season record", () => {
        const s = season();
        const draft = clubDraft(s);
        draft.roles = [...draft.roles, { id: "r-new", displayName: "Events Chair", fn: "programs", holderId: null, reportsToId: null }];
        const saved = reducer(s, { type: "saveClubSettings", draft, defaults: s.org.settings });
        expect(saved.roles.some(r => r.id === "r-new")).toBe(true);
        expect(saved.handoffRoles.find(r => r.roleId === "r-new")).toMatchObject({ outgoingId: null, interview: [], completed: false });
        expect(saved.handoff?.roleIds).toContain("r-new");
    });
    it("without a season, adding a role does not start one", () => {
        const s = seedDemo();
        const plain = { ...s, handoff: null, handoffRoles: [] };
        const draft = clubDraft(plain);
        draft.roles = [...draft.roles, { id: "r-new", displayName: "Events Chair", fn: "programs", holderId: null, reportsToId: null }];
        const saved = reducer(plain, { type: "saveClubSettings", draft, defaults: plain.org.settings });
        expect(saved.handoff).toBeNull();
        expect(saved.handoffRoles).toEqual([]);
    });
});
describe("B6: no step is done before anyone acts", () => {
    it("a fresh season shows the five steps with none done, so step 1 is still to do", () => {
        const s = { ...season(), viewerId: "alex" };
        expect(s.handoffRoles.every(r => r.interview.length === 0)).toBe(true);
        const steps = handoverSteps(s, "r-fin");
        expect(steps.map(x => x.done)).toEqual([false, false, false, false, false]);
        expect(steps[0]).toMatchObject({ id: "name", mine: true, locked: false });
    });
    it("the sample club's season keeps its example interviews (Phase 3 sample data unchanged)", () => {
        const sample = seedDemo(undefined, "v2");
        expect(sample.handoffRoles.some(r => r.interview.length > 0)).toBe(true);
    });
});
