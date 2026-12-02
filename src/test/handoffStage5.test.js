import { describe, expect, it } from "vitest";
import { seedDemo } from "../data/seed";
import { handbookSources, sanitizeHandbook, sourceFingerprint } from "../lib/handbook";
import { handoffQuestions, MAX_QUESTIONS, questionCandidates, readBackFlags } from "../lib/handoffQuestions";
import { roleDossier } from "../lib/roleDossier";
import { act, as, oldSeason, readyToHandOver, withRecord } from "./handoverHelpers";
/**
 * Handoff stage 5 (docs/HANDOFF_EXECUTION_PLAN.md §7): gap questions, the new officer's reading and read-back, the shadow task and the
 * check-ins. Since the five-step handover (2026-11-29, contract decisions 2–3) no action writes them; what stays is the record logic
 * that reads them and the saved data, which must survive the handover and a new round unchanged.
 */
const rec = (s, roleId = "r-fin") => s.handoffRoles.find(r => r.roleId === roleId);
function season() {
    return oldSeason({ ...seedDemo(), handoff: null, handoffRoles: [] });
}
const review = (over = {}) => ({ day: 30, on: "2026-11-01", clarity: 4, confidence: 3, welcome: 5, missing: "Who approves the USG forms.", accepted: false, ...over });
/** Old six-step data on the Treasurer record (a saved handbook, an answered and an open question, reading, read-back, a shadow task, a check-in), then Taylor named. */
function oldWork(reviews = [review()]) {
    const s0 = season();
    const src = handbookSources(s0, "r-fin");
    const shadow = s0.nodes.find(n => n.ownerId === "maya" && n.status !== "done").id;
    const saved = {
        interview: ["Reconcile after every event."], entries: sanitizeHandbook({ entries: src.slice(0, 6).map(x => ({ sourceId: x.id })) }, src), sources: src, fingerprint: sourceFingerprint(src),
        confirmed: true, approved: true, questions: [{ id: "q:generic:wrong", text: "What went wrong?", kind: "gap", status: "answered", answer: "Late receipts." }, { id: "q:unclear:Calendar", text: "Calendar unclear", kind: "unclear", status: "open", answer: "" }],
        readBack: { answers: ["a", "b", "c"], flags: [{ flagged: true, resolved: false }, { flagged: false, resolved: false }, { flagged: false, resolved: false }] }, shadowNodeId: shadow, reviews,
    };
    return { s: act(as(withRecord(s0, "r-fin", saved), "alex"), { kind: "setIncoming", roleId: "r-fin", successor: { kind: "new", name: "Taylor Example" } }), saved };
}
const finish = (s) => act(readyToHandOver(as(s, "alex"), "r-fin"), { kind: "complete", roleId: "r-fin" });
describe("questions from the records", () => {
    it("every question is worked out from a record with a hole, then the few every handoff should answer", () => {
        const s0 = seedDemo(undefined, "v2");
        const s = {
            ...s0,
            nodes: s0.nodes.map(n => n.id === "t-usg" ? { ...n, why: "" } : n),
            extensionRequests: [{ id: "x1", nodeId: "t-recon", ownerId: "maya", requestedOn: s0.today, requestedDate: s0.today, previousDeadline: null, draftLink: "", reason: "", status: "approved" }],
            silenceCases: [{ id: "q1", nodeId: "t-sponsor", ownerId: "maya", startedOn: s0.today, closedOn: null }],
            contacts: s0.contacts.map(c => c.id === "c-caterer" ? { ...c, lastContact: null } : c),
        };
        const ids = questionCandidates(s, "r-fin").map(q => q.id);
        expect(ids).toEqual(expect.arrayContaining(["q:purpose:t-usg", "q:reason:x1", "q:quiet:q1", "q:contact:c-caterer", "q:generic:wrong", "q:generic:help"]));
        expect(ids.length).toBeLessThanOrEqual(MAX_QUESTIONS);
        expect(new Set(ids).size).toBe(ids.length);
        expect(questionCandidates(s, "r-fin")).toEqual(questionCandidates(s, "r-fin")); // the same every time
    });
    it("asks for the first month when there is no interview yet, and never invents anything for an unknown role", () => {
        const s = season();
        expect(questionCandidates(s, "r-fin").map(q => q.id)).toContain("q:generic:first");
        expect(questionCandidates(s, "nope")).toEqual([]);
    });
    it("a leads-only contact is never asked about", () => {
        const s0 = seedDemo(undefined, "v2");
        const s = { ...s0, contacts: s0.contacts.map(c => c.id === "c-caterer" ? { ...c, visibility: "leads", lastContact: null } : c) };
        expect(questionCandidates(s, "r-fin").map(q => q.id)).not.toContain("q:contact:c-caterer");
    });
    it("saved answers keep their status when the questions are worked out again", () => {
        const { s } = oldWork();
        expect(handoffQuestions(s, rec(s)).find(q => q.id === "q:generic:wrong")).toMatchObject({ status: "answered", answer: "Late receipts." });
    });
    it("the word check ignores short and common words", () => {
        const sources = [{ id: "task:a", kind: "task", text: "Reconcile the receipts every month." }];
        expect(readBackFlags(["The thing", "reconcile receipts", "Zeppelins"], sources, ["task:a"])).toEqual([false, false, true]);
        expect(readBackFlags([""], sources, ["task:a"])).toEqual([false]);
    });
});
describe("old six-step work stays in saved data (contract decisions 2–3)", () => {
    it("the handover keeps the interview, handbook, questions, read-back, shadow task and check-ins untouched", () => {
        const { s, saved } = oldWork();
        const done = finish(s);
        expect(rec(done)).toMatchObject({ completed: true, ...saved });
    });
    it("naming someone else clears only what belonged to the person no longer named; the outgoing officer's words stay", () => {
        const { s, saved } = oldWork();
        const cleared = act(as(s, "alex"), { kind: "clearIncoming", roleId: "r-fin" });
        expect(rec(cleared)).toMatchObject({ incomingId: null, reading: {}, readBack: null, shadowNodeId: null, interview: saved.interview, entries: saved.entries, questions: saved.questions, approved: true });
    });
    it("a check-in the president accepted reaches the dossier and stays for the next round; one not accepted does not", () => {
        const accepted = finish(oldWork([review({ accepted: true })]).s);
        expect(roleDossier(accepted, "r-fin").blocks.lessons.find(r => r.id === "lesson:review:r-fin:30").text).toContain("Who approves the USG forms.");
        expect(handbookSources(accepted, "r-fin").map(x => x.id)).toContain("lesson:review:r-fin:30");
        const next = act(as(accepted, "alex"), { kind: "startRole", roleId: "r-fin" }); // a new round
        expect(rec(next).completed).toBe(false);
        expect(roleDossier(next, "r-fin").blocks.lessons.some(r => r.id === "lesson:review:r-fin:30")).toBe(true);
        const pending = finish(oldWork().s);
        expect(roleDossier(pending, "r-fin").blocks.lessons.some(r => r.id.startsWith("lesson:review:"))).toBe(false);
    });
});
