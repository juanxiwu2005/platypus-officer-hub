import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
import { Avatar, Hover } from "../ui";
import { dayLabel, directionOf, fullName, otherIds, otherLabel, pointsLabel, recipientsLabel, taskLabel } from "./shared";
const DIR_LABEL = { in: "Received", out: "Sent", cc: "Shared" };
/**
 * One cheer as someone in it sees it: who, the note, the date and the points (F1 card and F3 history). A cheer the viewer was
 * let know of (R1.1) reads "From Maya to Jordan" and shows its points without a sign: they are not the viewer's.
 * `compact` (the Team card) shows the note on the row, clamped to two lines (Juanxi's option B, 2026-11-26; Team's visible
 * word limit is 160 in scripts/word-count.mjs), with the full note one hover or tap away; the history dialog shows every note in full. The row's trigger is logged as "cheer-row"
 * (`data-log-name`), so the research log never records who is in a cheer.
 */
export function CheerRow({ s, c, viewerId, withTask, date, action, extra, compact }) {
    const dir = directionOf(c, viewerId);
    const task = withTask ? taskLabel(s, c.nodeId) : null;
    const who = dir === "cc"
        ? _jsxs(_Fragment, { children: ["From ", _jsx("b", { children: otherLabel(s, c, viewerId) }), " to ", _jsx("b", { children: recipientsLabel(s, c) })] })
        : _jsxs(_Fragment, { children: [dir === "in" ? "From" : "To", " ", _jsx("b", { children: otherLabel(s, c, viewerId) })] });
    const when = _jsx("span", { className: "ch-d", children: date ?? dayLabel(c.on, s.today) });
    return _jsxs("li", { className: `ch-fi${compact ? " compact" : ""}`, "data-testid": "cheer-row", "data-cheer": c.id, "data-dir": dir, children: [_jsx(Avatar, { name: fullName(s, otherIds(c, viewerId)[0]), size: "sm" }), compact
                // Team card (F1, Juanxi's option B): the note shows on the row, clamped to two lines; the hover or tap card keeps the full note.
                ? _jsxs("div", { className: "ch-fi-main", children: [_jsxs("div", { className: "ch-fi-who", children: [_jsx("span", { className: `ch-dir ${dir}`, children: DIR_LABEL[dir] }), _jsx(Hover, { className: "ch-hover", card: _jsxs("span", { className: "hc-line ch-hc-note", children: ["\u201C", c.note, "\u201D"] }), children: _jsx("span", { className: "ch-fi-trigger", tabIndex: 0, "data-testid": "cheer-row-who", "data-log-name": "cheer-row", children: who }) })] }), _jsxs("p", { className: "ch-fi-note", children: ["\u201C", c.note, "\u201D \u00B7 ", when] })] })
                : _jsxs("div", { className: "ch-fi-main", children: [_jsxs("div", { className: "ch-fi-who", children: [_jsx("span", { className: `ch-dir ${dir}`, children: DIR_LABEL[dir] }), who, task && _jsxs(_Fragment, { children: [" \u00B7 ", task] })] }), _jsxs("p", { className: "ch-fi-note", children: ["\u201C", c.note, "\u201D \u00B7 ", when, action && _jsxs(_Fragment, { children: [" \u00B7 ", action] })] }), extra] }), _jsx("span", { className: `ch-pts ${dir}`, children: pointsLabel(c, viewerId) })] });
}
