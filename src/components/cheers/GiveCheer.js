import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useId, useState } from "react";
import { useStore } from "../../data/store";
import { allowanceOf, canSendCheers, validateCheer } from "../../data/cheers";
import { ccCandidates, cheerRecipients } from "../../data/cheerViews";
import { CHEER_CARD_DEFAULT, CHEER_CARD_EMOJI, CHEER_CARD_NAME, CHEER_CARDS, MAX_CC, MAX_RECIPIENTS, NOTE_MAX, POINTS_DEFAULT, POINTS_MIN, POINTS_STEP } from "../../data/cheerRules";
import { Avatar, Empty } from "../ui";
import { useRail } from "../rail/RailContext";
import { CheerDialog } from "./CheerDialog";
import { firstName, fmtPoints, fullName, joinNames, toast } from "./shared";
import "../../styles/ch-01-cheers.css";
/** A typed points value: a whole number, or NaN while the field holds anything else (validateCheer then explains). */
const parsePoints = (text) => /^\d{1,9}$/.test(text.trim()) ? Number(text.trim()) : NaN;
/**
 * F2 (R1, amended by R1.1 §8): Give points, in the right rail's Details. To; points with − and + (steps of 50 from 100, any
 * whole number from 100 typed, at most what is left); the required note; a trophy; and "Also tell (optional)".
 * Send stays off until `validateCheer` allows it, then asks for confirmation in a dialog (a cheer cannot be undone). There is
 * no task field: a cheer opened from a finished task's thank prompt carries that task silently. Every cheer is emailed to its
 * recipients by Platypus (the demo records it and sends nothing), so there is no "Also email".
 * Research log: the selects that name people carry `data-log-value="omit"`, and the controls whose names say who carry a fixed
 * `data-log-name`, so the log never records who was cheered or who was let know.
 */
export default function GiveCheer({ toIds: initialTo, nodeId: initialNode }) {
    const { state, tryDispatch } = useStore();
    const rail = useRail();
    const viewer = state.viewerId;
    const ids = useId();
    const recipients = cheerRecipients(state, viewer);
    const [to, setTo] = useState(() => (initialTo ?? []).filter(id => recipients.some(p => p.id === id)).slice(0, MAX_RECIPIENTS));
    const [adding, setAdding] = useState(false);
    // §8.1: no task field; the thank prompt's task is kept as it came.
    const [nodeId] = useState(initialNode && state.nodes.some(n => n.id === initialNode) ? initialNode : "");
    const [pointsText, setPointsText] = useState(String(POINTS_DEFAULT));
    const [note, setNote] = useState("");
    const [card, setCard] = useState(CHEER_CARD_DEFAULT);
    const [cc, setCc] = useState([]);
    const [confirming, setConfirming] = useState(false);
    const [error, setError] = useState("");
    if (!canSendCheers(state, viewer))
        return _jsx(Empty, { children: "Only current officers can give points." });
    const allowance = allowanceOf(state, viewer);
    const points = parsePoints(pointsText);
    const ccIds = cc.filter(id => !to.includes(id));
    const action = { kind: "send", toIds: to, points, note, card, ...(ccIds.length ? { ccIds } : {}), ...(nodeId ? { nodeId } : {}) };
    const problem = validateCheer(state, viewer, action);
    const left = recipients.filter(p => !to.includes(p.id));
    // The most each recipient can get from what is left this week; the buttons stay within it.
    const perMax = Math.floor(allowance.left / Math.max(1, to.length));
    const up = Number.isFinite(points) ? Math.max(POINTS_MIN, (Math.floor(points / POINTS_STEP) + 1) * POINTS_STEP) : POINTS_MIN;
    // Down from a typed value above what is left goes straight to the last step that fits.
    const down = !Number.isFinite(points) ? POINTS_MIN
        : Math.max(POINTS_MIN, points > perMax ? Math.floor(perMax / POINTS_STEP) * POINTS_STEP : (Math.ceil(points / POINTS_STEP) - 1) * POINTS_STEP);
    const candidates = ccCandidates(state, viewer, to);
    const ccOpen = (list) => list.filter(p => !ccIds.includes(p.id));
    const roleName = (p) => state.roles.find(r => r.id === p.roleId)?.displayName;
    const optionLabel = (p) => { const role = roleName(p); return role ? `${p.name} · ${role}` : p.name; };
    const toNames = joinNames(to.map(id => fullName(state, id)));
    const toFirst = joinNames(to.map(id => firstName(fullName(state, id))));
    const send = () => {
        setConfirming(false);
        if (problem)
            return;
        if (!tryDispatch({ type: "cheerAction", action })) {
            setError("This cheer was not sent. Please try again.");
            return;
        }
        setError("");
        toast(`Cheer sent. ${toFirst} will ${to.length > 1 ? "each " : ""}get an email.`);
        rail.closeDetail();
    };
    const pick = (id) => { if (id)
        setTo(t => t.includes(id) ? t : [...t, id].slice(0, MAX_RECIPIENTS)); setAdding(false); };
    const addSelect = _jsxs("select", { id: `${ids}-add`, className: "ch-add", "aria-label": "Add a teammate", "data-log-value": "omit", value: "", onChange: e => pick(e.target.value), children: [_jsx("option", { value: "", children: "+ Add" }), left.map(p => _jsx("option", { value: p.id, children: p.name }, p.id))] });
    const ccAddable = ccOpen(candidates.suggested).length + ccOpen(candidates.others).length > 0;
    return _jsxs("form", { className: "ch-panel", "data-testid": "give-cheer", "aria-labelledby": `${ids}-h`, noValidate: true, onSubmit: e => { e.preventDefault(); if (!problem)
            setConfirming(true); }, children: [_jsxs("div", { className: "ch-head", children: [_jsx("h2", { id: `${ids}-h`, className: "ch-title", children: "Give points" }), _jsxs("span", { className: "ch-left", "data-testid": "cheer-form-left", children: [fmtPoints(allowance.left), " left this week"] })] }), _jsx("div", { children: to.length <= 1 && !adding ? _jsxs(_Fragment, { children: [_jsx("label", { className: "ch-label", htmlFor: `${ids}-to`, children: "To" }), _jsxs("div", { className: "ch-field", children: [to[0] && _jsx(Avatar, { name: fullName(state, to[0]), size: "sm" }), _jsxs("select", { id: `${ids}-to`, "data-testid": "cheer-to", "data-log-value": "omit", value: to[0] ?? "", onChange: e => setTo(e.target.value ? [e.target.value] : []), children: [_jsx("option", { value: "", children: "Choose a teammate" }), recipients.map(p => _jsx("option", { value: p.id, children: p.name }, p.id))] })] }), to.length === 1 && left.length > 0 && _jsx("button", { type: "button", className: "btn btn-quiet small ch-more", onClick: () => setAdding(true), children: "+ Add someone" })] }) : _jsxs(_Fragment, { children: [_jsx("span", { className: "ch-label", id: `${ids}-to-l`, children: "To" }), _jsxs("ul", { className: "ch-recips", "aria-labelledby": `${ids}-to-l`, "data-testid": "cheer-recipients", children: [to.map(id => _jsxs("li", { children: [_jsx(Avatar, { name: fullName(state, id), size: "sm" }), firstName(fullName(state, id)), _jsx("button", { type: "button", className: "ch-remove", "data-log-name": "cheer-remove", "aria-label": `Remove ${fullName(state, id)}`, onClick: () => setTo(t => t.filter(x => x !== id)), children: "\u2715" })] }, id)), to.length < MAX_RECIPIENTS && left.length > 0 && _jsx("li", { className: "ch-add-li", children: addSelect })] })] }) }), _jsxs("div", { children: [_jsx("label", { className: "ch-label", htmlFor: `${ids}-pts`, children: to.length > 1 ? "Points each" : "Points" }), _jsxs("div", { className: "ch-stepper", children: [_jsx("button", { type: "button", className: "btn ch-step", "aria-label": "Fewer points", "data-testid": "cheer-points-down", disabled: !Number.isFinite(points) ? false : points <= POINTS_MIN, onClick: () => setPointsText(String(down)), children: _jsx("span", { "aria-hidden": "true", children: "\u2212" }) }), _jsx("input", { id: `${ids}-pts`, className: "ch-points", type: "number", inputMode: "numeric", "data-testid": "cheer-points", min: POINTS_MIN, step: POINTS_STEP, max: Math.max(POINTS_MIN, perMax), "aria-describedby": `${ids}-pts-hint`, value: pointsText, onChange: e => setPointsText(e.target.value) }), _jsx("button", { type: "button", className: "btn ch-step", "aria-label": "More points", "data-testid": "cheer-points-up", disabled: up > perMax, onClick: () => setPointsText(String(up)), children: _jsx("span", { "aria-hidden": "true", children: "+" }) }), _jsx("span", { className: "ch-hint", id: `${ids}-pts-hint`, children: perMax >= POINTS_MIN ? `${fmtPoints(POINTS_MIN)} to ${fmtPoints(perMax)}` : `At least ${fmtPoints(POINTS_MIN)}` })] })] }), _jsxs("div", { children: [_jsxs("label", { className: "ch-label", htmlFor: `${ids}-note`, children: ["What did they do, and how did it help?", _jsx("span", { className: "ch-req", "aria-hidden": "true", children: "*" }), _jsx("span", { className: "sr-only", children: " (required)" })] }), _jsx("textarea", { id: `${ids}-note`, className: "ch-note", "data-log-name": "cheer-note", "data-testid": "cheer-note", rows: 3, required: true, "aria-required": "true", "aria-describedby": `${ids}-count`, value: note, onChange: e => setNote(e.target.value) }), _jsxs("div", { className: "ch-count", id: `${ids}-count`, children: [_jsx("span", { "data-testid": "cheer-problem", children: problem ?? "" }), _jsxs("span", { children: [note.trim().length, " / ", NOTE_MAX] })] })] }), _jsxs("div", { children: [_jsx("span", { className: "ch-label", id: `${ids}-card`, children: "Trophy" }), _jsx("div", { className: "ch-styles", role: "group", "aria-labelledby": `${ids}-card`, "data-testid": "cheer-trophies", children: CHEER_CARDS.map(c => _jsx("button", { type: "button", className: `ch-sw ch-sw-${c}${card === c ? " on" : ""}`, "aria-pressed": card === c, "aria-label": CHEER_CARD_NAME[c], onClick: () => setCard(c), children: _jsx("span", { "aria-hidden": "true", children: CHEER_CARD_EMOJI[c] }) }, c)) })] }), _jsxs("div", { children: [_jsx("label", { className: "ch-label", htmlFor: `${ids}-cc`, children: "Also tell (optional)" }), _jsxs("ul", { className: "ch-recips", "aria-label": "People to let know", "data-testid": "cheer-cc", children: [ccIds.map(id => _jsxs("li", { children: [_jsx(Avatar, { name: fullName(state, id), size: "sm" }), firstName(fullName(state, id)), _jsx("button", { type: "button", className: "ch-remove", "data-log-name": "cheer-cc-remove", "aria-label": `Do not tell ${fullName(state, id)}`, onClick: () => setCc(list => list.filter(x => x !== id)), children: "\u2715" })] }, id)), ccIds.length < MAX_CC && ccAddable && _jsx("li", { className: "ch-add-li", children: _jsxs("select", { id: `${ids}-cc`, className: "ch-add", "data-testid": "cheer-cc-add", "data-log-name": "cheer-cc-add", "data-log-value": "omit", value: "", onChange: e => { const id = e.target.value; if (id)
                                        setCc(list => list.includes(id) ? list : [...list, id].slice(0, MAX_CC)); }, children: [_jsx("option", { value: "", children: "+ Add" }), ccOpen(candidates.suggested).length > 0 && _jsx("optgroup", { label: "Suggested", children: ccOpen(candidates.suggested).map(p => _jsx("option", { value: p.id, children: optionLabel(p) }, p.id)) }), ccOpen(candidates.others).length > 0 && _jsx("optgroup", { label: "Other officers", children: ccOpen(candidates.others).map(p => _jsx("option", { value: p.id, children: optionLabel(p) }, p.id)) })] }) })] })] }), _jsxs("div", { className: "ch-send", children: [_jsx("span", { className: "ch-hint" }), _jsx("button", { type: "submit", className: "btn btn-primary", "data-testid": "cheer-send", disabled: !!problem, children: to.length > 1 ? `Send ${to.length} cheers` : "Send" })] }), error && _jsx("p", { className: "small late-text", role: "alert", children: error }), confirming && _jsxs(CheerDialog, { labelledBy: `${ids}-confirm-h`, onClose: () => setConfirming(false), narrow: true, testId: "cheer-confirm", children: [_jsxs("h2", { id: `${ids}-confirm-h`, className: "ch-title", children: ["Send ", fmtPoints(points), " points", to.length > 1 ? " each" : "", " to ", toNames, "?"] }), _jsxs("p", { className: "small muted ch-confirm-text", children: ["You can't undo this.", ccIds.length > 0 && _jsxs(_Fragment, { children: [" ", joinNames(ccIds.map(id => firstName(fullName(state, id)))), " will see it too."] })] }), _jsxs("div", { className: "ch-row ch-confirm-act", children: [_jsx("button", { type: "button", className: "btn", "data-autofocus": true, "data-testid": "cheer-confirm-cancel", onClick: () => setConfirming(false), children: "Cancel" }), _jsx("button", { type: "button", className: "btn btn-primary", "data-testid": "cheer-confirm-send", onClick: send, children: "Send" })] })] })] });
}
