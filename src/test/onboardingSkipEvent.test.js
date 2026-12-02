import { describe, expect, it } from "vitest";
import { seedDemo } from "../data/seed";
import { clubDraft, completeSetup } from "../data/settings";
import { parseCommand } from "../lib/commands";
import { freshDraft } from "../onboarding/draft";
import { finishSetup } from "../onboarding/founder/team/finish";
import { onboardingCopy } from "../onboarding/copy";
import { firstEventChoice, firstEventStep } from "../lib/onboardingRecord";
// Phase 3: the founder walkthrough's first event could be skipped (ob-3 to ob-6). Since ob-7 (2026-12-02) setup has no first event at all:
// Continue on Who does what calls completeSetup with no event (null) and no date (""); the first event moves to the phase 2 tour.
const base = () => seedDemo("2026-10-22");
const code = "12345678-1234-1234-1234-123456789abc";
describe("Setup without the first event", () => {
    it("sets the club up without creating the setup event", () => {
        const s = base(), d = clubDraft(s);
        d.name = "Fictional Skip Club";
        const next = completeSetup(s, d, null, "", code);
        expect(next).not.toBe(s);
        expect(next.org.name).toBe("Fictional Skip Club");
        expect(next.org.setupCompletedOn).toBe(s.today);
        expect(next.org.inviteCode).toBe(code);
        expect(next.events.some(e => e.id.startsWith("setup-event-"))).toBe(false);
        expect(next.nodes.some(n => n.eventId?.startsWith("setup-event-"))).toBe(false);
    });
    it("still refuses what it refused before: a bad invite code, a cadre, and a planned event with a bad date", () => {
        const s = base(), d = clubDraft(s);
        expect(completeSetup(s, d, null, "", "not-a-code")).toBe(s);
        const cadre = { ...s, viewerId: "maya" };
        expect(completeSetup(cadre, d, null, "", code)).toBe(cadre);
        const event = parseCommand("Plan Founder Dinner on Nov 19, 30 people, outside caterer, USG funding", s)[0];
        expect(completeSetup(s, d, event, "", code)).toBe(s);
    });
    it("Team's Continue (ob-7) never carries a first event: it moved to the phase 2 tour", () => {
        const s = base(), d = freshDraft(s);
        d.club.name = "Fictional Skip Club";
        d.club.mission = "Build robots together.";
        const done = finishSetup(d, d.club);
        expect(done.ok).toBe(true);
        expect(done.ok && "event" in done).toBe(false);
        expect(done.ok && completeSetup(s, done.club, null, "", code).events.some(e => e.id.startsWith("setup-event-"))).toBe(false);
    });
    it("keeps a typed mission, falls back to the standard line when it is empty, and writes no goals", () => {
        const s = base(), d = freshDraft(s);
        d.club.name = "Fictional Skip Club";
        const plain = finishSetup(d, d.club);
        expect(plain.ok && plain.club.mission).toBe(onboardingCopy.founder.team.mission);
        expect(plain.ok && plain.club.goals).toEqual([]);
        const own = finishSetup({ ...d, club: { ...d.club, mission: "Build robots together." } }, d.club);
        expect(own.ok && own.club.mission).toBe("Build robots together.");
        expect(plain.ok && completeSetup(s, plain.club, null, "", code)).not.toBe(s);
    });
    it("refuses a work group name that Settings would refuse", () => {
        const s = base(), d = freshDraft(s);
        d.club.name = "Fictional Skip Club";
        d.club.mission = "Build robots together.";
        expect(finishSetup({ ...d, teams: d.teams.map((t, i) => i === 1 ? { ...t, name: d.teams[0].name.toUpperCase() } : t) }, d.club).ok).toBe(false);
        expect(finishSetup({ ...d, teams: d.teams.map((t, i) => i === 0 ? { ...t, name: "  " } : t) }, d.club).ok).toBe(false);
    });
});
describe("firstEventChoice across flow versions (the export's plan-or-skip answer)", () => {
    const attempt = (flowVersion, step, events) => ({ id: "a", entry: "start", flowVersion, replay: 0, startedAt: 1, steps: events.map((event, i) => ({ step, event: event, at: 10 + i })) });
    it("reads the First event screen up to ob-5 and screen 1 since ob-6, so older files export the same answer", () => {
        expect(firstEventStep("ob-3")).toBe("founder.first-event");
        expect(firstEventStep("ob-5")).toBe("founder.first-event");
        expect(firstEventStep("ob-6")).toBe("founder.name");
        expect(firstEventStep("ob-7")).toBeNull();
        expect(firstEventChoice(attempt("ob-7", "founder.name", ["enter", "leave"]))).toBeNull(); // ob-7 has no first event to plan or skip
        expect(firstEventChoice(attempt("ob-5", "founder.first-event", ["enter", "skip", "leave"]))).toBe("skipped");
        expect(firstEventChoice(attempt("ob-4", "founder.first-event", ["enter", "leave"]))).toBe("planned");
        expect(firstEventChoice(attempt("ob-6", "founder.name", ["enter", "skip", "leave"]))).toBe("skipped");
        expect(firstEventChoice(attempt("ob-6", "founder.name", ["enter", "leave"]))).toBe("planned");
        // an ob-5 attempt's founder.name leave is not the first event's answer
        expect(firstEventChoice(attempt("ob-5", "founder.name", ["enter", "leave"]))).toBeNull();
    });
});
