import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { isolateDialog, trapTabKey } from "../../lib/focus";
import { sourceNames } from "../../lib/sourceNames";
/** A round studies the cards not yet known, in chapter order; when every card is known, it studies them all again. */
export function roundOf(chapter, known) {
    const open = chapter.cards.filter(c => !known.has(c.id)).map(c => c.id);
    return open.length ? open : chapter.cards.map(c => c.id);
}
/** "Source: Handbook" or "Sources: Handbook, Funding Guide": catalog names, each once, in order. */
export function sourceLine(ids) {
    const names = sourceNames(ids);
    return `${names.length === 1 ? "Source" : "Sources"}: ${names.join(", ")}`;
}
const chevron = (d) => _jsx("svg", { viewBox: "0 0 24 24", "aria-hidden": "true", fill: "none", stroke: "currentColor", strokeWidth: "1.8", strokeLinecap: "round", strokeLinejoin: "round", children: _jsx("path", { d: d }) });
/**
 * One chapter's rule cards as a modal flashcard deck. It is portalled to <body>, outside <main>, so the deck's text
 * never counts toward the page's word budget. Focus moves in on open, stays inside, and returns to the opener on close.
 */
export function CardDeck({ chapter, known, onMark, onClose, readFirst }) {
    // The round is fixed when it starts: "Know it" marks a card and moves on, it never removes the card, so the count reads
    // 1 of 7, 2 of 7, 3 of 7 (2026-11-30: removing it made "Card 1 of 7" turn into "Card 1 of 6"). "Again" moves the card to the
    // end of the round, which keeps the total. After the last card the round is done.
    const [round, setRound] = useState(() => roundOf(chapter, known));
    const [pos, setPos] = useState(0);
    const [finished, setFinished] = useState(false);
    const [flipped, setFlipped] = useState(false);
    const box = useRef(null), card = useRef(null), again = useRef(null);
    const refocus = useRef(false), keyFlipAt = useRef(-Infinity);
    const id = useId();
    const close = useRef(onClose);
    useEffect(() => { close.current = onClose; }, [onClose]);
    const byId = new Map(chapter.cards.map(c => [c.id, c]));
    const ids = round.filter(cardId => byId.has(cardId));
    const at = Math.min(pos, Math.max(0, ids.length - 1));
    const current = ids.length && !finished ? byId.get(ids[at]) : undefined;
    useEffect(() => {
        const dialog = box.current;
        if (!dialog)
            return;
        const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        const restore = isolateDialog(dialog);
        (card.current ?? again.current ?? dialog).focus();
        const keys = (event) => {
            trapTabKey(event, dialog);
            if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                close.current();
            }
        };
        document.addEventListener("keydown", keys, true);
        return () => { document.removeEventListener("keydown", keys, true); restore(); if (opener?.isConnected)
            opener.focus(); };
    }, []);
    // After Know it, Again or a move, the buttons that were pressed may be gone: focus goes back to the card (or to Study again).
    useLayoutEffect(() => {
        if (!refocus.current)
            return;
        refocus.current = false;
        (card.current ?? again.current)?.focus();
    });
    const go = (next) => { setPos(next); setFlipped(false); refocus.current = true; };
    const move = (delta) => { if (ids.length)
        go(Math.min(ids.length - 1, Math.max(0, at + delta))); };
    /** Move past the current card: to the next one, or, after the last, to the end of the round. */
    const advance = () => { if (at >= ids.length - 1) {
        setFinished(true);
        setFlipped(false);
        refocus.current = true;
    }
    else
        go(at + 1); };
    function knowIt() {
        if (!current)
            return;
        onMark(current.id, true);
        advance();
    }
    function studyLater() {
        if (!current)
            return;
        // The last card again is the end of this round; otherwise it goes to the end and the next card comes up in its place.
        if (at === ids.length - 1) {
            advance();
            return;
        }
        setRound([...ids.filter(cardId => cardId !== current.id), current.id]);
        go(at);
    }
    function studyAgain() { setRound(roundOf(chapter, known)); setFinished(false); go(0); }
    const flip = () => setFlipped(f => !f);
    // A keyboard press flips on keydown; the click a browser may still send for that key (detail 0) is the same press.
    const onCardClick = (event) => { if (event.detail === 0 && performance.now() - keyFlipAt.current < 1000)
        return; flip(); };
    const onCardKey = (event) => {
        if (event.key !== " " && event.key !== "Enter")
            return;
        event.preventDefault();
        keyFlipAt.current = performance.now();
        flip();
    };
    const onDialogKey = (event) => {
        if (event.key === "ArrowLeft") {
            event.preventDefault();
            move(-1);
        }
        else if (event.key === "ArrowRight") {
            event.preventDefault();
            move(1);
        }
    };
    const knownHere = chapter.cards.filter(c => known.has(c.id)).length;
    return createPortal(_jsx("div", { className: "lp-backdrop", onClick: event => { if (event.currentTarget === event.target)
            onClose(); }, children: _jsxs("div", { className: "lp-deck card", ref: box, role: "dialog", "aria-modal": "true", "aria-labelledby": `${id}-title`, tabIndex: -1, onKeyDown: onDialogKey, "data-testid": "card-deck", children: [_jsxs("header", { className: "lp-deck-head", children: [_jsx("h2", { id: `${id}-title`, children: chapter.title }), current && _jsx("span", { className: "lp-deck-count", "data-testid": "deck-count", children: `Card ${at + 1} of ${ids.length}` }), current && known.has(current.id) && _jsx("span", { className: "lp-deck-count", "data-testid": "deck-known", children: "Known" }), _jsx("button", { type: "button", className: "btn btn-quiet icon-btn", "aria-label": "Close", onClick: onClose, children: chevron("M6 6l12 12M18 6L6 18") })] }), readFirst && !readFirst.read && _jsxs("p", { className: "lp-deck-hint", "data-testid": "deck-read-first", children: ["Read ", readFirst.href ? _jsx("a", { href: readFirst.href, target: "_blank", rel: "noopener noreferrer", "aria-label": `${readFirst.title} (opens in a new tab)`, onClick: () => readFirst.onOpen?.(), onAuxClick: e => { if (e.button === 1)
                                readFirst.onOpen?.(); }, ...(readFirst.custom ? { "data-log-name": "Club reading", "data-log-href": "omit" } : {}), children: readFirst.title }) : _jsx("b", { children: readFirst.title }), " first."] }), current ? _jsxs(_Fragment, { children: [_jsx("button", { type: "button", ref: card, className: "lp-card", "data-side": flipped ? "back" : "front", onClick: onCardClick, onKeyDown: onCardKey, "data-testid": "deck-card", children: flipped ? _jsxs(_Fragment, { children: [_jsx("span", { className: "lp-answer", children: current.answer }), current.detail && _jsx("span", { className: "lp-detail", children: current.detail }), current.conflict && _jsxs("span", { className: "lp-conflict", "data-testid": "deck-conflict", children: [_jsx("b", { children: "Sources disagree." }), " ", current.conflict] }), !!current.sources.length && _jsx("span", { className: "lp-sources", "data-testid": "deck-sources", children: sourceLine(current.sources) })] }) : _jsxs(_Fragment, { children: [_jsx("span", { className: "lp-q", children: current.question }), _jsx("span", { className: "lp-flip-hint", children: "Show answer" })] }) }), _jsx("span", { className: "sr-only", "aria-live": "polite", children: flipped ? current.answer : "" }), _jsxs("footer", { className: "lp-deck-foot ctl-row", children: [_jsx("button", { type: "button", className: "btn btn-quiet icon-btn", "aria-label": "Previous card", disabled: at === 0, onClick: () => move(-1), children: chevron("M15 5l-7 7 7 7") }), flipped && _jsxs("span", { className: "lp-deck-actions ctl-row", children: [_jsx("button", { type: "button", className: "btn", onClick: studyLater, children: "Again" }), _jsx("button", { type: "button", className: "btn btn-primary", onClick: knowIt, children: "Know it" })] }), _jsx("button", { type: "button", className: "btn btn-quiet icon-btn", "aria-label": "Next card", disabled: at >= ids.length - 1, onClick: () => move(1), children: chevron("M9 5l7 7-7 7") })] })] }) : _jsxs("div", { className: "lp-done", "data-testid": "deck-done", children: [_jsxs("p", { children: [_jsx("b", { children: "Round done." }), " ", `${knownHere} of ${chapter.cards.length} known.`] }), _jsxs("div", { className: "ctl-row", children: [_jsx("button", { type: "button", ref: again, className: "btn btn-primary", onClick: studyAgain, disabled: !chapter.cards.length, children: "Study again" }), _jsx("button", { type: "button", className: "btn", onClick: onClose, children: "Close" })] })] })] }) }), document.body);
}
