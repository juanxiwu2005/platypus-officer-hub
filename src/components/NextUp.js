import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useStore } from "../data/store";
import { canLead } from "../data/permissions";
import { fmtShort } from "../lib/dates";
import { isLate } from "../lib/taskDue";
import { nextUp } from "../lib/nextUp";
import { useRail } from "./rail/RailContext";
import { NodePill, firstNameOf } from "./ui";
import "../styles/s3-next-up.css";
/**
 * "Next up" under the event's flow (S3): who acts next and what will be late, at most five rows.
 * A row opens the step's details, like its dot. Remind opens the existing reminder draft (president and VP only).
 */
export function NextUp({ eventId, sched, forecast, onOpen }) {
    const { state } = useStore();
    const rail = useRail();
    const rows = nextUp(state, sched, forecast, eventId);
    const lead = canLead(state);
    return _jsxs("section", { className: "card next-up", "aria-labelledby": "next-up-title", "data-testid": "next-up", children: [_jsx("h3", { id: "next-up-title", children: "Next up" }), rows.length ? _jsx("ol", { className: "next-up-list", children: rows.map(({ node, reason, club }) => {
                    const owner = state.people.find(p => p.id === node.ownerId);
                    return _jsxs("li", { "data-testid": `next-up-${node.id}`, "data-reason": reason, children: [_jsxs("button", { type: "button", className: "next-up-row", onClick: () => onOpen(node.id), children: [_jsx("span", { className: "next-up-name", children: node.title }), _jsx("span", { className: `next-up-owner${owner ? "" : " muted"}`, children: firstNameOf(owner?.name) }), _jsxs("span", { className: `small num nowrap${isLate(node, club, state.today) ? " late-text" : ""}`, children: ["Due ", fmtShort(club)] }), reason === "risk" ? _jsx("span", { className: "tag late", children: "At risk" }) : reason === "watch" ? _jsx("span", { className: "tag warn", children: "Watch" }) : _jsx(NodePill, { node: node, small: true })] }), lead && owner && owner.id !== state.viewerId && _jsx("button", { type: "button", className: "btn small", "aria-label": `Remind ${firstNameOf(owner.name)} about ${node.title}`, onClick: () => rail.show({ kind: "nudge", id: node.id }), children: "Remind" })] }, node.id);
                }) }) : _jsx("p", { className: "small muted", "data-testid": "next-up-empty", children: "Nothing is late or due to start." })] });
}
