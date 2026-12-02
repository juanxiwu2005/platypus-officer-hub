import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { Bar, fraction } from "./shared";
/** One row per chapter: title, Required pill, known/total with a thin bar, and a read-first hint while that reading is unread. */
export function ChapterList({ chapters, known, readIds, readingTitles, onOpen, showOptional, countInWords, readOnly }) {
    return _jsx("ul", { className: "lp-chapters", "data-testid": "chapter-list", children: chapters.filter(c => showOptional || c.required).map(c => {
            const total = c.cards.length;
            const done = c.cards.filter(card => known.has(card.id)).length;
            const first = c.readFirst && !readIds.has(c.readFirst) ? readingTitles[c.readFirst] ?? null : null;
            const body = _jsxs(_Fragment, { children: [_jsxs("span", { className: "lp-chapter-title", children: [c.title, c.required && _jsx("span", { className: "pill sm lp-req", children: "Required" })] }), first && !readOnly && _jsx("span", { className: "lp-chapter-hint", "data-testid": "chapter-read-first", children: `Read ${first} first` }), _jsxs("span", { className: "lp-chapter-meter", children: [_jsx(Bar, { value: done, max: total, label: `${done} of ${total} cards known` }), _jsx("span", { className: "lp-count", children: countInWords ? `${done} of ${total}` : fraction(done, total) })] })] });
            return _jsx("li", { children: readOnly ? _jsx("div", { className: "lp-chapter", "data-testid": `chapter-${c.id}`, children: body })
                    : _jsx("button", { type: "button", className: "lp-chapter", onClick: () => onOpen(c.id), "data-testid": `chapter-${c.id}`, children: body }) }, c.id);
        }) });
}
