import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { seedDemo, SCHEMA_VERSION } from "../data/seed";
import { loadStateWithNotice, loggedReducer, reducer, STORAGE_KEY } from "../data/store";
import { cleanReading, handoverReadingIds, isHttpsUrl, READING_IDS, READINGS_MAX, sanitizeHandoverReadings, validHandoverReadings, withSanitizedReadings } from "../data/learning/readings";
import { DEFAULT_HANDOVER_READINGS, handoverReadingList, nextClubReadingId } from "../data/learning/readingList";
import { handoverBlockers, handoverLearning, handoverSteps } from "../lib/handoverSteps";
import { describeClick } from "../lib/uiLog";
import { clubDraft, startWorkspace } from "../data/settings";
import { parseCommand } from "../lib/commands";
import { act, as, handOver, incomingFor, learnedAll, oldSeason, readyToHandOver, REQUIRED_CARD_IDS } from "./handoverHelpers";
/**
 * The club's handover reading list (Juanxi 2026-11-30): `org.handoverReadings`, edited by a lead in Settings → Onboarding. The
 * default is the six school documents; step 2, its blockers and the reducer's complete gate count the club's current list.
 */
const seed = () => seedDemo(undefined, "v2");
const save = (s, readings) => reducer(s, { type: "saveHandoverReadings", readings });
const CLUB = { id: "club-1", title: "Platypus Club handoff notes", url: "https://example.org/club-handoff", why: "What last year's officers wrote down.", kind: "club" };
const withList = (s, list) => ({ ...s, org: { ...s.org, handoverReadings: list } });
const plain = () => as({ ...seedDemo(), handoff: null, handoffRoles: [] }, "alex");
beforeEach(() => window.localStorage.clear());
afterEach(() => window.localStorage.clear());
describe("the default list", () => {
    it("is the six school documents with their catalog links, so a save without a list behaves as before", () => {
        const s = seed();
        expect(s.org.handoverReadings).toBeUndefined();
        expect(handoverReadingIds(s)).toEqual([...READING_IDS]);
        expect(DEFAULT_HANDOVER_READINGS.map(r => [r.id, r.kind])).toEqual(READING_IDS.map(id => [id, "school"]));
        expect(DEFAULT_HANDOVER_READINGS.every(r => isHttpsUrl(r.url))).toBe(true);
        expect(handoverReadingList(s).every(r => !r.custom)).toBe(true);
        expect(validHandoverReadings(DEFAULT_HANDOVER_READINGS)).toEqual(DEFAULT_HANDOVER_READINGS);
        expect(SCHEMA_VERSION).toBe(23);
    });
});
describe("validation", () => {
    it("accepts https links only, with a dotted host and no spaces or user name", () => {
        for (const ok of ["https://example.org", "https://www.example.org/a/b?c=d#e", "https://docs.example.org/document/d/abc/edit"])
            expect(isHttpsUrl(ok), ok).toBe(true);
        for (const bad of ["http://example.org", "javascript:alert(1)", "https://", "https://localhost/x", "https://exa mple.org", "https://user:pw@example.org", "ftp://example.org", "", 7, null, `https://example.org/${"a".repeat(500)}`])
            expect(isHttpsUrl(bad), String(bad)).toBe(false);
    });
    it("holds the limits: title 1–100, url at most 500, why at most 160, one line, and the kind that matches the id", () => {
        expect(cleanReading({ ...CLUB, title: "  Our   notes \n" })).toEqual({ ...CLUB, title: "Our notes" });
        expect(cleanReading({ ...CLUB, why: "   " })).toEqual({ id: CLUB.id, title: CLUB.title, url: CLUB.url, kind: "club" });
        expect(cleanReading({ ...CLUB, title: "x".repeat(100) })).not.toBeNull();
        expect(cleanReading({ ...CLUB, why: "y".repeat(160) })).not.toBeNull();
        const bad = [
            { ...CLUB, title: "" }, { ...CLUB, title: "x".repeat(101) }, { ...CLUB, title: 3 }, { ...CLUB, why: "y".repeat(161) }, { ...CLUB, why: 7 },
            { ...CLUB, url: "http://example.org" }, { ...CLUB, kind: "school" }, { ...CLUB, id: "handbook" }, { ...CLUB, id: "club-0" }, { ...CLUB, id: "club-x" },
            { ...CLUB, id: "constitution", kind: "school" }, { ...CLUB, kind: undefined }, null, "club-1", [CLUB],
        ];
        for (const b of bad)
            expect(cleanReading(b), JSON.stringify(b)).toBeNull();
    });
    it("a list to save has 1–12 valid readings with unique ids; anything wrong refuses the whole list", () => {
        const twelve = Array.from({ length: READINGS_MAX }, (_, i) => ({ ...CLUB, id: `club-${i + 1}` }));
        expect(validHandoverReadings(twelve)).toHaveLength(12);
        expect(validHandoverReadings([...twelve, { ...CLUB, id: "club-13" }])).toBeNull();
        expect(validHandoverReadings([])).toBeNull();
        expect(validHandoverReadings([CLUB, CLUB])).toBeNull();
        expect(validHandoverReadings([CLUB, { ...CLUB, id: "club-2", url: "http://example.org" }])).toBeNull();
        expect(validHandoverReadings("list")).toBeNull();
    });
    it("a loaded list keeps what can be read: bad rows and repeated ids go, at most 12; nothing usable means the default", () => {
        const raw = [CLUB, { ...CLUB, title: "" }, { ...CLUB, title: "Repeated id" }, DEFAULT_HANDOVER_READINGS[0], "junk", ...Array.from({ length: 20 }, (_, i) => ({ ...CLUB, id: `club-${i + 2}` }))];
        const clean = sanitizeHandoverReadings(raw);
        expect(clean).toHaveLength(12);
        expect(clean.slice(0, 2).map(r => r.id)).toEqual(["club-1", "handbook"]);
        expect(sanitizeHandoverReadings([{ ...CLUB, url: "javascript:x" }])).toBeNull();
        expect(sanitizeHandoverReadings({})).toBeNull();
    });
});
describe("saveHandoverReadings (the store action)", () => {
    it("a lead saves a valid list, and null restores the school documents; repeating a save changes nothing", () => {
        const s = seed();
        const list = [CLUB, ...DEFAULT_HANDOVER_READINGS.slice(0, 2)];
        const saved = save(s, list);
        expect(saved.org.handoverReadings).toEqual(list);
        expect(save(saved, structuredClone(list))).toBe(saved);
        const restored = save(saved, null);
        expect("handoverReadings" in restored.org).toBe(false);
        expect(handoverReadingIds(restored)).toEqual([...READING_IDS]);
        expect(save(restored, null)).toBe(restored);
    });
    it("only a lead (the president or the VP) may save; everyone else is refused", () => {
        const s = seed();
        for (const viewer of ["maya", "jordan", "sam", "priya"]) {
            const v = as(s, viewer);
            expect(save(v, [CLUB]), viewer).toBe(v);
        }
        // A vice president is a lead, like the president.
        const jordan = s.people.find(p => p.id === "jordan");
        const withVp = { ...s, viewerId: "vera", roles: [...s.roles, { id: "r-vp", displayName: "Vice President", fn: "vice_president", holderId: "vera", reportsToId: "r-pres" }],
            people: [...s.people, { ...jordan, id: "vera", name: "Vera Example", email: "vera.example@example.org", roleId: "r-vp" }] };
        expect(save(withVp, [CLUB]).org.handoverReadings).toEqual([CLUB]);
        const saved = save(s, [CLUB]);
        expect(save(as(saved, "maya"), null).org.handoverReadings).toEqual([CLUB]);
    });
    it("refuses an invalid list instead of dropping rows: too many, empty, http, a repeated id, a wrong kind", () => {
        const s = seed();
        const bad = [[], Array.from({ length: 13 }, (_, i) => ({ ...CLUB, id: `club-${i + 1}` })), [{ ...CLUB, url: "http://example.org" }],
            [CLUB, CLUB], [{ ...CLUB, kind: "school" }], [{ ...CLUB, title: "" }], "junk", { 0: CLUB }];
        for (const b of bad)
            expect(save(s, b), JSON.stringify(b).slice(0, 60)).toBe(s);
    });
    it("the research log records ids, kinds and counts, never a title, link or why line", () => {
        let root = { app: seed(), log: [] };
        root = loggedReducer(root, { action: { type: "saveHandoverReadings", readings: [CLUB, DEFAULT_HANDOVER_READINGS[0]] }, at: 1 });
        root = loggedReducer(root, { action: { type: "saveHandoverReadings", readings: null }, at: 2 });
        expect(root.log.map(e => [e.payload, e.before ?? null])).toEqual([
            [{ items: 2, club: 1, ids: ["club-1", "handbook"] }, { handoverReadings: { schoolDefault: true } }],
            [{ schoolDefault: true }, { handoverReadings: { items: 2, club: 1, ids: ["club-1", "handbook"] } }],
        ]);
        expect(JSON.stringify(root.log)).not.toMatch(/example\.org|handoff notes|last year|asu\.edu|Handbook 2026/);
    });
});
describe("loading, import, reset and first-time setup", () => {
    it("cleans a damaged saved list on load and import, and removes one with nothing usable", () => {
        const s = seed();
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(withList(s, [CLUB, { ...CLUB, id: "club-2", url: "http://x.org" }])));
        expect(loadStateWithNotice().state.org.handoverReadings).toEqual([CLUB]);
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...s, org: { ...s.org, handoverReadings: "junk" } }));
        expect("handoverReadings" in loadStateWithNotice().state.org).toBe(false);
        const imported = reducer(s, { type: "replace", state: withList(s, [{ ...CLUB, title: "  Spaced   out  " }]) });
        expect(imported.org.handoverReadings).toEqual([{ ...CLUB, title: "Spaced out" }]);
        const clean = withList(s, [CLUB]);
        expect(withSanitizedReadings(clean)).toBe(clean);
        expect(withSanitizedReadings(s)).toBe(s);
    });
    it("a clean saved list loads unchanged; reset restores the seed (the school documents)", () => {
        const s = save(seed(), [CLUB]);
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
        expect(loadStateWithNotice().state.org.handoverReadings).toEqual([CLUB]);
        expect("handoverReadings" in reducer(s, { type: "reset" }).org).toBe(false);
    });
    it("a new club made in first-time setup starts with the default list", () => {
        const CODE = "12345678-1234-1234-1234-123456789abc";
        const s = save(seed(), [CLUB]);
        const mixer = parseCommand("Plan Welcome Mixer on Nov 19, 30 people", s)[0];
        expect("handoverReadings" in startWorkspace(s, clubDraft(s), mixer, "2026-11-19", CODE).org).toBe(false);
        const next = reducer(s, { type: "completeSetup", draft: clubDraft(s), event: mixer, date: "2026-11-19", inviteCode: CODE });
        expect(next.org.setupCompletedOn).toBe(s.today);
        expect("handoverReadings" in next.org).toBe(false);
    });
});
describe("step 2 counts the club's list", () => {
    const named = () => { const s = act(plain(), { kind: "setIncoming", roleId: "r-fin", successor: { kind: "new", name: "Taylor Example" } }); return { s, who: incomingFor(s, "r-fin") }; };
    it("the counts read n of m against the list; a removed document no longer counts, an added one is one more", () => {
        const { s, who } = named();
        const all = learnedAll(s, who);
        expect(handoverLearning(all, who)).toMatchObject({ read: 6, readings: 6 });
        const shorter = withList(all, DEFAULT_HANDOVER_READINGS.slice(0, 3));
        expect(handoverLearning(shorter, who)).toMatchObject({ read: 3, readings: 3 });
        expect(handoverSteps(shorter, "r-fin")[1]).toMatchObject({ done: true, detail: "3 of 3 read" });
        const longer = withList(all, [...DEFAULT_HANDOVER_READINGS, CLUB]);
        expect(handoverLearning(longer, who)).toMatchObject({ read: 6, readings: 7 });
        expect(handoverSteps(longer, "r-fin")[1]).toMatchObject({ done: false, locked: false, detail: "6 of 7 read" });
        // Saved ids are kept: going back to the default list counts the six again.
        expect(handoverLearning(withList(longer, [...DEFAULT_HANDOVER_READINGS]), who).read).toBe(6);
    });
    it("an added reading opens step 2 again for a handover in progress, but not for a completed one", () => {
        const ready = readyToHandOver(plain(), "r-fin");
        expect(handoverSteps(ready, "r-fin").map(x => x.done)).toEqual([true, true, true, true, false]);
        const added = save(ready, [...DEFAULT_HANDOVER_READINGS, CLUB]);
        const steps = handoverSteps(added, "r-fin");
        expect(steps[1]).toMatchObject({ done: false, locked: false, detail: "6 of 7 read" });
        expect(steps[4].locked).toBe(true);
        expect(handoverBlockers(added, "r-fin")).toEqual(["Taylor has read 6 of 7 documents."]);
        expect(act(added, { kind: "complete", roleId: "r-fin" })).toBe(added);
        const done = handOver(plain(), "r-fin");
        const later = save(done, [...DEFAULT_HANDOVER_READINGS, CLUB]);
        expect(handoverSteps(later, "r-fin").every(x => x.done)).toBe(true);
        expect(handoverBlockers(later, "r-fin")).toEqual([]);
    });
    it("the reducer's complete gate agrees with handoverBlockers for custom lists too", () => {
        const { s, who } = named();
        const custom = [DEFAULT_HANDOVER_READINGS[2], CLUB];
        const learning = (read) => ({ [who]: { read, known: [...REQUIRED_CARD_IDS], opened: read } });
        const meet = (x) => as(act(as(act(x, { kind: "meetDone", roleId: "r-fin" }), who), { kind: "meetConfirm", roleId: "r-fin" }), "alex");
        const base = withList(s, custom);
        const partly = { ...base, learning: learning(["funding"]) };
        const fully = { ...base, learning: learning(["funding", "club-1"]) };
        // Read under the default list, then the club's list changed: the school ids alone do not cover club-1.
        const met = withList(meet(learnedAll(s, who)), custom);
        const states = [base, partly, fully, meet(fully), met, withList(meet(fully), [CLUB]), withList(met, DEFAULT_HANDOVER_READINGS.slice(0, 1)),
            oldSeason(withList(plain(), custom)), readyToHandOver(withList(plain(), custom), "r-fin")];
        for (const x of states)
            expect(act(x, { kind: "complete", roleId: "r-fin" }) !== x).toBe(handoverBlockers(x, "r-fin").length === 0);
        expect(states.filter(x => handoverBlockers(x, "r-fin").length === 0).length).toBe(3);
    });
});
describe("club ids and the research log of screen events", () => {
    it("a new club id is one above every club id on the list, in Undo history and in anyone's progress: never reused", () => {
        const s = seed();
        expect(nextClubReadingId(s, DEFAULT_HANDOVER_READINGS)).toBe("club-1");
        expect(nextClubReadingId(s, [CLUB, { ...CLUB, id: "club-4" }])).toBe("club-5");
        expect(nextClubReadingId(s, [], [[{ ...CLUB, id: "club-7" }], null])).toBe("club-8");
        const someone = { ...s, learning: { maya: { read: ["club-9"], known: [], opened: ["club-11"] } } };
        expect(nextClubReadingId(someone, [CLUB])).toBe("club-12");
    });
    it("a link marked data-log-href=omit records that it was external, never its address; its fixed name replaces the club's title", () => {
        const a = document.createElement("a");
        a.href = "https://example.org/secret-handoff";
        a.textContent = "Platypus Club handoff notes";
        a.setAttribute("data-log-name", "Club reading");
        a.setAttribute("data-log-href", "omit");
        document.body.appendChild(a);
        const ev = describeClick(a, "/handoff/r-fin", window.location.origin);
        expect(ev.payload).toMatchObject({ name: "Club reading", external: true, href: "omitted" });
        expect(JSON.stringify(ev)).not.toMatch(/secret|handoff notes/);
        a.removeAttribute("data-log-href");
        expect(describeClick(a, "/handoff/r-fin", window.location.origin).payload.href).toBe("example.org/secret-handoff");
        a.remove();
    });
});
