import { describe, expect, it } from "vitest";
import { seedDemo } from "../data/seed";
import { CONDITIONS, EVENT_STEPS, branchMatchesEvent, buildEventNodes, stepsFor } from "../engine/playbooks";
import { checkWorkflow } from "../engine/workflow";
import { DEFAULT_WORKFLOW_BRANCHES, branchConditionLabel, branchConditions, conditionsOf, resolveBranches, scopeKey, validateBranchDefinitions } from "../engine/workflowBranches";
const branch = (patch = {}) => ({ id: "local-checks", title: "Local requirements", order: 12, side: "before_event", ...patch });
const event = (patch = {}) => ({ id: "conditions", name: "Fictional event", date: "2027-04-16", type: "social", headcount: 60, venue: "campus", food: "none", funding: "none", speaker: false, checks: {}, goalId: null, playbookId: "asu-event-v2", ...patch });
const step = (patch = {}) => ({ key: "local-step", title: "Local check", fn: "programs", phase: "prepare", estDays: 1, tier: "light", dependsOn: ["plan"], why: "Confirm local requirements.", source: "Club workflow", custom: true, placement: { branchId: "local-checks", order: 0 }, ...patch });
const includes = (ev, definition, item = step()) => stepsFor(ev, [...EVENT_STEPS, item], [definition]).some(candidate => candidate.key === item.key);
const invalid = (conditions) => branch({ conditions: conditions });
const flags = [false, true];
describe("multiple workflow branch requirements", () => {
    it.each(flags.flatMap(speaker => flags.map(travel => ({ speaker, travel }))))("requires speaker=$speaker and travel=$travel together", ({ speaker, travel }) => {
        const definition = branch({ conditions: ["speaker", "travel"] });
        const ev = event({ speaker, checks: { travel } });
        expect(branchMatchesEvent(ev, definition)).toBe(speaker && travel);
        expect(includes(ev, definition)).toBe(speaker && travel);
    });
    it.each(flags.flatMap(speaker => flags.flatMap(travel => flags.map(rsvp => ({ speaker, travel, rsvp })))))("ANDs branch requirements and existing step scope: speaker=$speaker travel=$travel rsvp=$rsvp", ({ speaker, travel, rsvp }) => {
        const definition = branch({ conditions: ["speaker", "travel"] });
        const item = step({ cond: "rsvp" });
        expect(conditionsOf(item, [definition])).toEqual(["speaker", "travel", "rsvp"]);
        expect(includes(event({ speaker, checks: { travel, rsvp } }), definition, item)).toBe(speaker && travel && rsvp);
    });
    it("keeps legacy single requirements readable and uses the explicit new list in preference", () => {
        const legacy = branch({ condition: "speaker" });
        expect(branchConditions(legacy)).toEqual(["speaker"]);
        expect(includes(event(), legacy)).toBe(false);
        expect(includes(event({ speaker: true }), legacy)).toBe(true);
        const changed = { ...legacy, conditions: ["travel"] };
        expect(branchConditions(changed)).toEqual(["travel"]);
        expect(includes(event({ speaker: false, checks: { travel: true } }), changed)).toBe(true);
        expect(includes(event({ speaker: true, checks: { travel: false } }), changed)).toBe(false);
    });
    it("uses an explicit empty list for every event, clearing a legacy condition without removing step scope", () => {
        const definition = branch({ condition: "speaker", conditions: [] });
        expect(branchConditions(definition)).toEqual([]);
        expect(branchConditionLabel(definition)).toBe("Every event");
        expect(includes(event(), definition)).toBe(true);
        expect(includes(event(), definition, step({ cond: "rsvp" }))).toBe(false);
        expect(branchConditions()).toEqual([]);
        expect(branchConditionLabel()).toBe("Every event");
        expect(branchMatchesEvent(event())).toBe(true);
    });
    it("deduplicates selection order without mutating the stored list and uses order-independent scope keys", () => {
        const definition = branch({ conditions: ["speaker", "travel", "speaker"] });
        expect(branchConditions(definition)).toEqual(["speaker", "travel"]);
        expect(definition.conditions).toEqual(["speaker", "travel", "speaker"]);
        expect(validateBranchDefinitions([definition])).toBeNull();
        expect(branchConditionLabel(definition)).toBe("Guest speaker and Travel");
        expect(scopeKey(step(), [definition])).toBe(scopeKey(step(), [branch({ conditions: ["travel", "speaker"] })]));
    });
    it("keeps default single-condition branches unchanged and lets a saved explicit empty list override them", () => {
        const speaker = DEFAULT_WORKFLOW_BRANCHES.find(item => item.id === "speaker");
        expect(branchConditions(speaker)).toEqual(["externalGuest"]);
        expect(branchConditionLabel(speaker)).toBe("Speaker or partner");
        const resolved = resolveBranches([], [{ ...speaker, conditions: [] }]);
        expect(branchConditions(resolved.find(item => item.id === "speaker"))).toEqual([]);
        expect(branchConditions(speaker)).toEqual(["externalGuest"]);
    });
    it("preserves all requirements through snapshots, serialization and node inheritance", () => {
        const definition = branch({ condition: "externalGuest", conditions: ["speaker", "travel"] });
        const item = step({ cond: "rsvp" }), raw = JSON.stringify({ branches: [definition], steps: [...EVENT_STEPS, item] });
        const restored = JSON.parse(raw);
        const before = JSON.stringify(restored);
        const cloned = resolveBranches(restored.steps, restored.branches);
        const inherited = step({ key: "local-next", placement: { branchId: item.placement.branchId, order: 1 }, cond: item.cond });
        expect(conditionsOf(inherited, cloned)).toEqual(["speaker", "travel", "rsvp"]);
        const ev = event({ speaker: true, checks: { travel: true, rsvp: true }, workflowBranches: cloned });
        const nodes = buildEventNodes(ev, seedDemo(undefined, "v2").roles, { steps: [...restored.steps, inherited] });
        expect(nodes.find(node => node.stepKey === inherited.key)).toMatchObject({ cond: "rsvp", placement: inherited.placement });
        cloned.find(candidate => candidate.id === definition.id).conditions.push("access");
        expect(JSON.stringify(restored)).toBe(before);
        expect(definition.conditions).toEqual(["speaker", "travel"]);
    });
    it("passes dependencies through an inactive multi-condition branch", () => {
        const definition = branch({ conditions: ["speaker", "travel"] }), item = step();
        const steps = [...EVENT_STEPS.map(candidate => candidate.key === "backup" ? { ...candidate, dependsOn: [item.key] } : candidate), item];
        const inactive = stepsFor(event({ speaker: true, checks: { travel: false } }), steps, [definition]);
        expect(inactive.some(candidate => candidate.key === item.key)).toBe(false);
        expect(inactive.find(candidate => candidate.key === "backup")?.dependsOn).toEqual(["plan"]);
        const active = stepsFor(event({ speaker: true, checks: { travel: true } }), steps, [definition]);
        expect(active.find(candidate => candidate.key === "backup")?.dependsOn).toEqual([item.key]);
        const keys = new Set(inactive.map(candidate => candidate.key));
        expect(inactive.every(candidate => candidate.dependsOn?.every(key => keys.has(key)) ?? true)).toBe(true);
    });
});
describe("requirements match the visible event checklist", () => {
    it("does not infer a checked funding requirement from a dues field", () => {
        const definition = branch({ conditions: ["funding", "travel"] });
        expect(includes(event({ funding: "dues", checks: { funding: false, travel: true } }), definition)).toBe(false);
        expect(includes(event({ funding: "dues", checks: { travel: true } }), definition)).toBe(false);
        expect(includes(event({ funding: "none", checks: { funding: true, travel: true } }), definition)).toBe(true);
    });
    it("does not infer outside food, onsite food, or school approval checkboxes from derived event facts", () => {
        const cases = [
            { condition: "externalFood", patch: { food: "offsite", checks: { externalFood: false } } },
            { condition: "onsiteFood", patch: { food: "onsite", checks: { onsiteFood: false } } },
            { condition: "schoolApproval", patch: { headcount: 300, checks: { schoolApproval: false } } },
        ];
        for (const { condition, patch } of cases) {
            expect(CONDITIONS[condition](event(patch))).toBe(true);
            expect(includes(event(patch), branch({ conditions: [condition] }))).toBe(false);
            expect(includes(event(patch), branch({ condition }))).toBe(true);
            expect(includes(event(patch), branch({ conditions: [] }), step({ cond: condition }))).toBe(true);
        }
    });
    it("uses canonical food and speaker inputs instead of stale checklist copies", () => {
        const definition = branch({ conditions: ["speaker", "food"] });
        expect(includes(event({ speaker: true, food: "dining", checks: { speaker: false, food: false } }), definition)).toBe(true);
        expect(includes(event({ speaker: false, food: "none", checks: { speaker: true, food: true } }), definition)).toBe(false);
    });
    it("retains derived semantics for old events with no checklist map", () => {
        const ev = event({ checks: undefined, funding: "dues", food: "offsite" });
        expect(includes(ev, branch({ conditions: ["funding", "externalFood"] }))).toBe(true);
        expect(includes(ev, branch({ condition: "funding" }))).toBe(true);
    });
});
describe("scope identity preserves predicate semantics", () => {
    it("blocks moving the food-exception rule into a stricter explicit checkbox branch", () => {
        const original = EVENT_STEPS.find(item => item.key === "foodCompliance");
        const definition = branch({ conditions: ["externalFood"] });
        const moved = { ...original, placement: { branchId: definition.id, order: 0 } };
        const ev = event({ food: "offsite", checks: {} });
        // Display names may flatten, but protection must compare the actual predicates.
        expect(conditionsOf(original)).toEqual(conditionsOf(moved, [definition]));
        expect(scopeKey(original)).toBe("rule:externalFood");
        expect(scopeKey(moved, [definition])).toBe("check:externalFood&rule:externalFood");
        expect(stepsFor(ev).some(item => item.key === original.key)).toBe(true);
        const changed = EVENT_STEPS.map(item => item.key === original.key ? moved : item);
        expect(stepsFor(ev, changed, [definition]).some(item => item.key === original.key)).toBe(false);
        expect(checkWorkflow(changed, seedDemo(undefined, "v2").roles, undefined, [definition]).some(issue => issue.level === "blocked" && issue.key === original.key && /branch cannot change/.test(issue.text))).toBe(true);
    });
    it.each(["funding", "externalFood", "onsiteFood", "schoolApproval"])("distinguishes explicit %s from the derived legacy rule", condition => {
        const item = step({ cond: condition });
        const legacy = branch({ condition }), explicit = branch({ conditions: [condition] });
        expect(scopeKey(item, [legacy])).toBe(`rule:${condition}`);
        expect(scopeKey(item, [explicit])).toBe(`check:${condition}&rule:${condition}`);
    });
    it.each(["food", "speaker", "travel", "alcohol"])("keeps truly identical %s predicates equivalent", condition => {
        const item = step({ cond: condition });
        expect(scopeKey(item, [branch({ condition })])).toBe(scopeKey(item, [branch({ conditions: [condition] })]));
    });
    it("allows an ASU alcohol step to move when the explicit checkbox predicate is truly unchanged", () => {
        const original = EVENT_STEPS.find(item => item.key === "alcohol");
        const definition = branch({ conditions: ["alcohol"] });
        const moved = { ...original, placement: { branchId: definition.id, order: 0 } };
        const changed = EVENT_STEPS.map(item => item.key === original.key ? moved : item);
        expect(scopeKey(original)).toBe(scopeKey(moved, [definition]));
        expect(checkWorkflow(changed, seedDemo(undefined, "v2").roles, undefined, [definition]).filter(issue => issue.level === "blocked")).toEqual([]);
    });
    it("does not carry an obsolete legacy predicate into an explicit empty selection", () => {
        const item = step(), cleared = branch({ condition: "externalFood", conditions: [] });
        expect(scopeKey(item, [cleared])).toBe("always");
        expect(scopeKey(item, [branch({ condition: "externalFood" })])).toBe("rule:externalFood");
    });
});
describe("invalid branch requirements never enable work", () => {
    it.each([null, "speaker", 1, {}, ["speaker", "unknown"], ["__proto__"], [false], [null], Array.from({ length: 1000 }, () => "speaker")])("rejects malformed requirements %j without broadening generation", value => {
        const definition = invalid(value), ev = event({ speaker: true, checks: { travel: true } });
        expect(validateBranchDefinitions([definition])).toBeTruthy();
        expect(branchConditions(definition)).not.toEqual([]);
        expect(branchConditionLabel(definition)).toBe("Invalid requirements");
        expect(includes(ev, definition)).toBe(false);
    });
    it("validates only the authoritative list when an obsolete legacy condition remains", () => {
        const definition = branch({ condition: "unknown", conditions: [] });
        expect(validateBranchDefinitions([definition])).toBeNull();
        expect(branchConditions(definition)).toEqual([]);
        expect(includes(event(), definition)).toBe(true);
        expect(includes(event({ speaker: true }), branch({ condition: "unknown" }))).toBe(false);
    });
});
