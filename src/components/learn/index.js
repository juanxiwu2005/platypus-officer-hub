// Presentational pieces of Rules → Study (src/pages/RulesStudy.tsx). Driven by props only: no store or page imports.
// The one lookup is the card's source names (src/lib/sourceNames.ts), so a record id never reaches the screen.
export { CardDeck, roundOf, sourceLine } from "./CardDeck";
export { ReadingList } from "./ReadingList";
export { ChapterList } from "./ChapterList";
export { RevealTip } from "./RevealTip";
export { Bar, fraction } from "./shared";
