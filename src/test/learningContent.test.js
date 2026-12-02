import { describe, expect, it } from "vitest";
import { CHAPTERS, REQUIRED_READING } from "../data/learning/content";
import { policySourceById } from "../data/policyCatalog";
const cards = CHAPTERS.flatMap(chapter => chapter.cards);
describe("learning path rule-card content", () => {
    it("lists the six required readings with unique ids and their catalog titles", () => {
        expect(REQUIRED_READING.map(reading => reading.id)).toEqual(["handbook", "eventGuidelines", "funding", "reservations", "outdoor", "foodSafety"]);
        expect(new Set(REQUIRED_READING.map(reading => reading.id)).size).toBe(6);
        for (const reading of REQUIRED_READING) {
            const record = policySourceById(reading.policyRecordId);
            expect(record, reading.policyRecordId).toBeDefined();
            expect(reading.title).toBe(record?.officialName);
            expect(reading.why.trim().split(/\s+/).length).toBeLessThan(20);
            for (const chapterId of reading.chapterIds)
                expect(CHAPTERS.some(chapter => chapter.id === chapterId), chapterId).toBe(true);
        }
    });
    it("has chapters c1 to c9 with c1 to c6 required and a reading before each required chapter", () => {
        expect(CHAPTERS.map(chapter => chapter.id)).toEqual(["c1", "c2", "c3", "c4", "c5", "c6", "c7", "c8", "c9"]);
        expect(CHAPTERS.filter(chapter => chapter.required).map(chapter => chapter.id)).toEqual(["c1", "c2", "c3", "c4", "c5", "c6"]);
        const readingIds = new Set(REQUIRED_READING.map(reading => reading.id));
        for (const chapter of CHAPTERS) {
            expect(chapter.title.trim()).not.toBe("");
            if (chapter.readFirst)
                expect(readingIds.has(chapter.readFirst), chapter.id).toBe(true);
        }
    });
    it("keeps card ids unique, numbered in order and matching their chapter", () => {
        expect(new Set(cards.map(card => card.id)).size).toBe(cards.length);
        for (const chapter of CHAPTERS) {
            chapter.cards.forEach((card, index) => {
                expect(card.id).toMatch(/^c[1-9]-\d{2}$/);
                expect(card.chapterId).toBe(chapter.id);
                expect(card.id).toBe(`${chapter.id}-${String(index + 1).padStart(2, "0")}`);
            });
        }
    });
    it("cites only catalog records and has a question and answer on every card", () => {
        for (const card of cards) {
            expect(card.question.trim(), card.id).not.toBe("");
            expect(card.answer.trim(), card.id).not.toBe("");
            expect(card.sources.length, card.id).toBeGreaterThan(0);
            for (const source of card.sources)
                expect(policySourceById(source), `${card.id} ${source}`).toBeDefined();
            for (const text of [card.question, card.answer, card.detail ?? "", card.conflict ?? ""]) {
                expect(text, card.id).not.toMatch(/https?:|www\.|@|\d{3}[.\- ]\d{3}[.\- ]\d{4}/);
            }
        }
    });
    it("carries the 93 cards of the source deck: 75 required and 18 optional", () => {
        expect(CHAPTERS.map(chapter => chapter.cards.length)).toEqual([9, 12, 19, 16, 10, 9, 5, 6, 7]);
        expect(cards).toHaveLength(93);
        expect(CHAPTERS.filter(chapter => chapter.required).flatMap(chapter => chapter.cards)).toHaveLength(75);
    });
});
