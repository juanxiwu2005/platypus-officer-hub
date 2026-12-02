import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { isOpenItem } from "./board";
import "./board.css";
const LIGHT = { red: "tb-l-red", amber: "tb-l-amber", green: "tb-l-green" };
/**
 * The three lights (Juanxi 2026-12-02, z1 v4). Every band starts collapsed and opens when its header is pressed. Only one
 * band is open at a time, so opening one folds the others; the band that holds the item open in Details is opened for it. A tile only selects: its Details open in the rail.
 * `action` (Send N emails, or Choose how reminders go out) sits in the red band's header row.
 */
export function TrafficBoard({ bands, seen, selected, onPick, action, summaryRef }) {
    const [open, setOpen] = useState(null);
    const owner = selected ? bands.find(b => b.items.some(x => x.id === selected))?.band : undefined;
    useEffect(() => { if (owner)
        setOpen(owner); }, [owner, selected]);
    const toggle = (band) => setOpen(o => o === band ? null : band);
    return _jsx("div", { className: "tb-bands", "data-testid": "traffic-board", children: bands.map(b => {
            const expanded = open === b.band && b.items.length > 0;
            const region = `tb-tiles-${b.band}`;
            let group = "";
            return _jsxs("section", { className: `card tb-band${expanded ? " open" : ""}`, "data-testid": `band-${b.band}`, "data-band": b.band, children: [_jsxs("div", { className: "tb-head-row", "data-testid": b.band === "red" ? "rq-summary" : undefined, children: [_jsx("h2", { className: "tb-h", children: _jsxs("button", { ref: b.band === "red" ? summaryRef : undefined, type: "button", className: "tb-head", "aria-expanded": expanded, "aria-controls": region, disabled: !b.items.length, "data-testid": `band-toggle-${b.band}`, onClick: () => toggle(b.band), children: [_jsx("span", { className: `tb-light ${LIGHT[b.band]}${b.count ? "" : " off"}`, "aria-hidden": "true", children: b.count }), _jsxs("span", { className: "tb-head-text", children: [_jsxs("span", { className: "tb-title", children: [b.heading, _jsxs("span", { className: "sr-only", children: [": ", b.count, "."] })] }), " ", _jsx("span", { className: "tb-sum", "data-testid": b.band === "red" ? "rq-summary-line" : `band-summary-${b.band}`, children: b.summary })] }), _jsx("span", { className: "tb-chev", "aria-hidden": "true" })] }) }), b.band === "red" && action && _jsx("span", { className: "tb-action", children: action })] }), _jsx("div", { id: region, className: "tb-tiles", hidden: !expanded, children: expanded && b.items.map(x => {
                            const heading = x.group !== group ? _jsx("h3", { className: "tb-group", children: x.group }) : null;
                            group = x.group;
                            return _jsx(TileWithHeading, { heading: heading, item: x, done: !isOpenItem(x, seen), selected: selected === x.id, onPick: onPick }, x.id);
                        }) })] }, b.band);
        }) });
}
function TileWithHeading({ heading, item: x, done, selected, onPick }) {
    return _jsxs(_Fragment, { children: [heading, _jsxs("button", { type: "button", className: `tb-tile${selected ? " sel" : ""}${done ? " done" : ""}`, "data-testid": "rq-tile", "data-item": x.id, "data-kind": x.kind, "data-node": x.nodeId, "data-recipient": x.recipientId, "aria-current": selected || undefined, onClick: () => onPick(x.id), children: [_jsx("b", { children: x.title }), _jsx("small", { children: x.meta }), _jsx("span", { className: `tb-tag tb-t-${x.tag.tone}`, children: x.tag.label })] })] });
}
