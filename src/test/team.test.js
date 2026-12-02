import { describe, expect, it } from "vitest";
import { seedDemo } from "../data/seed";
import { availabilityGrid, availabilityKey, availableAt, calendarDraftUrl, cellKey, cellsToSlots, commonMeetingSlots, contributionBoard, mondayOf, suggestMeetingTimes, teamMemberIds, slotsToCells, sundayOf, weeklySlotsOn, whoIsFree, workload } from "../engine/team";
import { validateProfile, profilePatch } from "../data/settings";
const base = () => seedDemo("2026-10-22");
describe("team workload and recognition", () => {
    it("keeps legacy contribution records while the board derives recognition from the completed steps", () => {
        const s = base();
        for (const c of s.contributions) {
            const n = s.nodes.find(n => n.id === c.nodeId);
            expect(c.points).toBe(({ light: 1, medium: 2, heavy: 3 }[n.tier]) + (c.onTime ? 1 : 0));
        }
    });
    it("weights estimated effort, urgency and dependency impact while excluding completed or far-future work", () => {
        const s = base(), template = s.nodes[0];
        s.nodes = [1, 2, 3, 4].map(i => ({ ...template, id: String(i), ownerId: "maya", tier: "medium", status: "accepted", latestStart: i === 4 ? "2027-01-01" : "2026-10-23", clubDeadline: i === 4 ? "2027-01-04" : "2026-10-30" }));
        expect(workload(s, "maya")).toMatchObject({ band: "Focused", through: "2026-11-05" });
        s.nodes[0].estDays = 10;
        s.nodes[1].estDays = 8;
        s.nodes[1].tier = "heavy";
        expect(workload(s, "maya").band).toBe("Needs support");
        s.nodes[0].status = "done";
        s.nodes[1].status = "done";
        s.nodes[2].status = "done";
        expect(workload(s, "maya").band).toBe("Room to help");
    });
    it("deduplicates completed contributions, excludes future work and shares tied ranks", () => {
        const s = base(), n = s.nodes[0];
        n.status = "done";
        const c = { personId: "alex", nodeId: n.id, points: 3, onTime: true, completedOn: s.today };
        s.contributions = [c, c, { ...c, personId: "maya" }, { ...c, personId: "jordan", completedOn: "2027-01-01" }, { ...c, nodeId: s.nodes.find(x => x.status !== "done").id, personId: "sam" }];
        const board = contributionBoard(s);
        expect(board.find(r => r.person.id === "alex")).toMatchObject({ rank: 1, impactLevel: 4, reliabilityLabel: "Excellent" });
        expect(board.find(r => r.person.id === "maya")?.rank).toBe(1);
        expect(board.find(r => r.person.id === "jordan")?.reliabilityLabel).toBe("New");
    });
    it("never uses personal planning buffers as workload or contribution inputs", () => {
        const s = base(), w = workload(s, "maya"), c = contributionBoard(s);
        s.people[1].personalBufferDays = 5;
        expect(workload(s, "maya")).toEqual(w);
        expect(contributionBoard(s).map(r => r.score)).toEqual(c.map(r => r.score));
    });
});
describe("self-reported meeting intersection", () => {
    it("returns three nonoverlapping Thursday slots shared by every attendee", () => {
        const s = base();
        expect(commonMeetingSlots(s, s.people.map(p => p.id), s.today, 30).slots).toEqual([{ from: "18:30", to: "19:00" }, { from: "19:00", to: "19:30" }, { from: "19:30", to: "20:00" }]);
    });
    it("joins adjacent availability and respects the requested duration", () => {
        const s = base();
        s.people[0].freeSlots = [{ day: 4, from: "18:00", to: "18:30" }, { day: 4, from: "18:30", to: "19:00" }];
        expect(commonMeetingSlots(s, ["alex"], s.today, 60).slots).toEqual([{ from: "18:00", to: "19:00" }]);
        expect(commonMeetingSlots(s, ["alex"], s.today, 90).slots).toHaveLength(0);
    });
    it("reports missing availability and no overlap without inferring calendar contents", () => {
        const s = base();
        s.people[0].freeSlots = [];
        expect(commonMeetingSlots(s, ["alex"], s.today, 30).reason).toContain("has not shared");
        s.people[0].freeSlots = [{ day: 4, from: "08:00", to: "09:00" }];
        expect(commonMeetingSlots(s, ["alex", "maya"], s.today, 30).reason).toContain("No shared time");
    });
    it.each(["2026-11-05", "2026-11-26", "2026-12-08", "2026-12-21"])("blocks busy weeks, holidays, finals or winter break: %s", date => {
        const s = base();
        const r = commonMeetingSlots(s, s.people.map(p => p.id), date, 30);
        expect(r.slots).toHaveLength(0);
        expect(r.reason).toContain("No club meeting");
        expect(r.reason).not.toContain("Sam");
    });
    it("rejects invalid dates, attendees and durations", () => {
        const s = base();
        for (const [ids, date, duration] of [[[], s.today, 30], [["alex", "alex"], s.today, 30], [["missing"], s.today, 30], [["alex"], "2026-02-30", 30], [["alex"], "2026-10-21", 30], [["alex"], s.today, 45]])
            expect(commonMeetingSlots(s, ids, date, duration).slots).toHaveLength(0);
    });
    it("makes an Arizona Calendar draft with no guests unless given, and normalizes busy weeks to Mondays", () => {
        const u = new URL(calendarDraftUrl("2026-10-22", "18:30", "19:00"));
        expect(u.searchParams.get("ctz")).toBe("America/Phoenix");
        expect(u.searchParams.get("dates")).toBe("20261022T183000/20261022T190000");
        expect(u.searchParams.has("add")).toBe(false);
        expect(mondayOf("2026-10-22")).toBe("2026-10-19");
        expect(mondayOf("2026-10-25")).toBe("2026-10-19");
        expect(sundayOf("2026-10-22")).toBe("2026-10-18");
        expect(sundayOf("2026-10-18")).toBe("2026-10-18");
    });
});
describe("When2meet-style meeting grid", () => {
    it("keeps recurring availability as the default while a dated exception changes only that week", () => {
        const s = base(), alex = s.people[0], thisThursday = s.today, nextThursday = "2026-10-29";
        expect(availableAt(alex, thisThursday, 18 * 60)).toBe(true);
        alex.availabilityOverrides = { [availabilityKey(thisThursday, 18 * 60)]: false };
        expect(availableAt(alex, thisThursday, 18 * 60)).toBe(false);
        expect(availableAt(alex, nextThursday, 18 * 60)).toBe(true);
        expect(availabilityGrid(s, [alex.id], thisThursday)[0].slots.find(x => x.from === 18 * 60)?.free).toBe(0);
    });
    it("applies a weekly edit from its effective date without rewriting earlier availability", () => {
        const s = base(), alex = s.people[0], original = alex.freeSlots;
        alex.freeSlots = [];
        alex.weeklyAvailabilityHistory = [{ startsOn: "0000-01-01", freeSlots: original }, { startsOn: "2026-10-29", freeSlots: [] }];
        expect(weeklySlotsOn(alex, s.today)).toEqual(original);
        expect(availableAt(alex, s.today, 18 * 60)).toBe(true);
        expect(availableAt(alex, "2026-10-29", 18 * 60)).toBe(false);
    });
    it("counts how many chosen officers are free in each half hour", () => {
        const s = base(), g = availabilityGrid(s, s.people.map(p => p.id), s.today);
        const thu = g[0].slots, at = (h, m = 0) => thu.find(x => x.from === h * 60 + m).free;
        expect(g).toHaveLength(7);
        expect(g[0].slots).toHaveLength(28);
        expect(at(17, 30)).toBe(0);
        expect(at(18)).toBe(4);
        expect(at(18, 30)).toBe(5);
        expect(at(19, 30)).toBe(5);
        expect(at(20)).toBe(0);
    });
    it("names who is free and who is not, including availability explicitly selected on a weekend", () => {
        const s = base(), ids = s.people.map(p => p.id);
        const r = whoIsFree(s, ids, s.today, 18 * 60, 18 * 60 + 30);
        expect(r.free).toHaveLength(4);
        expect(r.busy.map(p => p.id)).toEqual([s.people[3].id]);
        expect(whoIsFree(s, ids, "2026-12-08", 18 * 60 + 30, 19 * 60).free).toHaveLength(0);
        expect(whoIsFree(s, ["alex"], s.today, 18 * 60, 20 * 60 + 30).free).toHaveLength(0);
        s.people[0].freeSlots = [{ day: 0, from: "10:00", to: "11:00" }, { day: 6, from: "10:00", to: "11:00" }];
        expect(whoIsFree(s, ["alex"], "2026-10-18", 10 * 60, 10 * 60 + 30).free).toHaveLength(1);
        expect(availabilityGrid(s, ["alex"], "2026-10-18")[6].slots.find(x => x.from === 10 * 60)?.free).toBe(1);
    });
    it("turns painted cells into merged weekly slots and back, keeping times outside the grid", () => {
        const cells = new Set([cellKey(4, 20), cellKey(4, 21), cellKey(4, 22), cellKey(1, 0)]);
        const slots = cellsToSlots(cells, [{ day: 1, from: "06:00", to: "09:00" }, { day: 2, from: "22:00", to: "23:00" }]);
        expect(slots).toEqual([{ day: 1, from: "06:00", to: "08:00" }, { day: 1, from: "08:00", to: "08:30" }, { day: 2, from: "22:00", to: "23:00" }, { day: 4, from: "18:00", to: "19:30" }]);
        expect([...slotsToCells(slots)].sort()).toEqual([...cells].sort());
    });
    it("round-trips the seeded availability and keeps painted profiles valid", () => {
        const s = base(), me = s.people[0], again = cellsToSlots(slotsToCells(me.freeSlots), me.freeSlots);
        expect(again).toEqual([{ day: 1, from: "18:00", to: "20:00" }, { day: 4, from: "18:00", to: "20:00" }]);
        const alternating = new Set(Array.from({ length: 7 }, (_, d) => Array.from({ length: 14 }, (_, j) => cellKey(d, j * 2))).flat());
        expect(validateProfile({ ...profilePatch(me), freeSlots: cellsToSlots(alternating, []) })).toBeNull();
    });
});
describe("Meeting time v6 suggestions", () => {
    const officers = ["alex", "maya", "jordan", "sam", "priya"];
    it("gives at most three times, one per day, everyone free first", () => {
        const s = base(), r = suggestMeetingTimes(s, officers, 60);
        expect(r).toHaveLength(3);
        expect(new Set(r.map(x => x.date)).size).toBe(3);
        expect(r.every(x => x.busy.length === 0 && x.to - x.from === 60)).toBe(true);
        expect(r.map(x => x.date)).toEqual([...r.map(x => x.date)].sort());
    });
    it("stays the same for the same people and length, so picking one never reshuffles them", () => {
        const s = base();
        expect(suggestMeetingTimes(s, officers, 60)).toEqual(suggestMeetingTimes(s, [...officers], 60));
    });
    it("skips closures and each attendee's busy weeks", () => {
        const s = base(), r = suggestMeetingTimes(s, officers, 30, 60, 60);
        expect(r.filter(x => x.date >= "2026-11-09" && x.date <= "2026-11-15").every(x => x.busy.includes("maya"))).toBe(true);
        expect(r.some(x => x.date === "2026-11-26")).toBe(false);
    });
    it("offers a one-short time only with three or more people, and only after every everyone-free day", () => {
        const s = base();
        s.people.forEach(p => { if (p.id !== "maya")
            p.freeSlots = [{ day: 4, from: "18:00", to: "19:00" }]; });
        const solo = suggestMeetingTimes(s, ["alex", "jordan", "maya"], 60, 28, 10);
        expect(solo.length).toBeGreaterThan(0);
        const firstNear = solo.findIndex(x => x.busy.length);
        if (firstNear >= 0)
            expect(solo.slice(firstNear).every(x => x.busy.length === 1)).toBe(true);
        expect(suggestMeetingTimes(s, ["alex", "maya"], 60, 28, 10).every(x => x.busy.length === 0)).toBe(true);
    });
    it("returns nothing for one person or a length off the half hour", () => {
        const s = base();
        expect(suggestMeetingTimes(s, ["alex"], 60)).toEqual([]);
        expect(suggestMeetingTimes(s, officers, 45)).toEqual([]);
    });
    it("finds a Settings team's members through their roles", () => {
        const s = base();
        s.org.workflowRoleTeams = { "r-fin": "t-money", "r-sec": "t-money", "r-pres": "t-lead" };
        expect(teamMemberIds(s, "t-money")).toEqual(["maya", "priya"]);
        expect(teamMemberIds(s, "nope")).toEqual([]);
    });
    it("fills the Calendar draft's guest list with valid, unique addresses only", () => {
        const u = new URL(calendarDraftUrl("2026-10-22", "18:30", "19:30", "Sync", ["maya.chen@example.org", " jordan.patel@example.org ", "maya.chen@example.org", "not an email", ""]));
        expect(u.searchParams.get("add")).toBe("maya.chen@example.org,jordan.patel@example.org");
        expect(new URL(calendarDraftUrl("2026-10-22", "18:30", "19:30", "Sync", [])).searchParams.has("add")).toBe(false);
    });
    it("puts the meeting title on the Calendar draft", () => {
        expect(new URL(calendarDraftUrl("2026-10-22", "18:30", "19:30", "Budget review")).searchParams.get("text")).toBe("Budget review");
        expect(new URL(calendarDraftUrl("2026-10-22", "18:30", "19:30", "  ")).searchParams.get("text")).toBe("Fictional club planning meeting");
    });
});
