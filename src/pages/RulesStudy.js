import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useState } from "react";
import { Link } from "react-router-dom";
import { useStore } from "../data/store";
import { PageHead } from "../components/Page";
import { CHAPTERS } from "../data/learning/content";
import { CardDeck, ChapterList, ReadingList, fraction } from "../components/learn";
import { currentHandoverStep, HANDOVER_STEP_IDS, handoverSteps, myIncomingRoleId } from "../lib/handoverSteps";
import { useReadings } from "./handover/useReadings";
/**
 * Rules → Study (Juanxi, 2026-11-29): the club's readings (Settings → Onboarding, 2026-11-30; default the six school documents),
 * then the rule-card chapters, on one page. Read the documents first, then flip the cards; each chapter keeps its read-first hint
 * while its school document is on the list. A reading can be marked read once its link was opened (open first, as in the
 * handover). Everyone studies, and progress is the viewer's own (learnAction). Loaded lazily from Rules (`/rules?view=study`), so
 * the card content never reaches the startup bundle (guarded by src/test/learningBundle.test.ts). A next officer
 * (myIncomingRoleId) also gets one line back to their handover, which counts the same progress
 * (docs/feedback-fix/HANDOFF_FIVE_STEP_CONTRACT.md §5).
 */
const REQUIRED_CARDS = CHAPTERS.filter(c => c.required).flatMap(c => c.cards.map(card => card.id));
export default function RulesStudy() {
    const { state } = useStore();
    const { items, known, readIds, titles, onOpen, onToggle, readFirst, dispatch } = useReadings();
    const [open, setOpen] = useState(null);
    const [optional, setOptional] = useState(false);
    const readCount = items.filter(item => item.read).length;
    const knownCount = REQUIRED_CARDS.filter(id => known.has(id)).length;
    const chapter = open ? CHAPTERS.find(c => c.id === open) : undefined;
    const handover = myIncomingRoleId(state);
    return _jsxs(_Fragment, { children: [_jsx(PageHead, { path: "/rules", title: "Study the rules", actions: _jsx(Link, { className: "btn small", to: "/rules", children: "Back to rules" }) }), handover && _jsxs("p", { className: "lp-handover-link", "data-testid": "study-handover-link", children: [_jsx("span", { children: `Your handover: step ${currentHandoverStep(handoverSteps(state, handover)) + 1} of ${HANDOVER_STEP_IDS.length}` }), _jsx(Link, { className: "btn small", to: `/handoff/${encodeURIComponent(handover)}`, "aria-label": "Open your handover", children: "Open" })] }), _jsxs("section", { className: "card stack", "aria-labelledby": "study-reading-title", "data-testid": "study-reading", children: [_jsxs("header", { className: "action-row", children: [_jsx("h2", { id: "study-reading-title", children: "1. Read first" }), _jsx("span", { className: "small muted", "data-testid": "study-reading-count", children: `${fraction(readCount, items.length)} read` })] }), _jsx(ReadingList, { items: items, onOpen: onOpen, onToggle: onToggle })] }), _jsxs("section", { className: "card stack", "aria-labelledby": "study-cards-title", "data-testid": "study-cards", children: [_jsxs("header", { className: "action-row", children: [_jsx("h2", { id: "study-cards-title", children: "2. Rule cards" }), _jsx("span", { className: "small muted", "data-testid": "study-cards-count", children: `${fraction(knownCount, REQUIRED_CARDS.length)} known` })] }), _jsx(ChapterList, { chapters: CHAPTERS, known: known, readIds: readIds, readingTitles: titles, onOpen: setOpen, showOptional: optional }), _jsx("div", { className: "action-row", children: _jsx("button", { type: "button", className: "btn small", "aria-pressed": optional, onClick: () => setOptional(o => !o), children: optional ? "Hide optional" : "Show optional" }) })] }), chapter && _jsx(CardDeck, { chapter: chapter, known: known, onClose: () => setOpen(null), onMark: (cardId, k) => dispatch({ type: "learnAction", action: { kind: "card", cardId, known: k } }), readFirst: readFirst(chapter) })] });
}
