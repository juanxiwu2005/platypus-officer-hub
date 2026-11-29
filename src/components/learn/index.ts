// Presentational pieces of Rules → Study (src/pages/RulesStudy.tsx). Driven by props only: no store or page imports.
// The one lookup is the card's source names (src/lib/sourceNames.ts), so a record id never reaches the screen.
export { CardDeck, roundOf, sourceLine, type CardDeckProps } from "./CardDeck"
export { ReadingList, type ReadingItem, type ReadingListProps } from "./ReadingList"
export { ChapterList, type ChapterListProps } from "./ChapterList"
export { RevealTip } from "./RevealTip"
export { Bar, fraction } from "./shared"
