import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useId } from "react";
import { Link } from "react-router-dom";
import { useStore } from "../../data/store";
import { WHEN_LABEL } from "../../lib/checklist";
import { checklistItems, mayTickChecklist } from "../../lib/handoverChecklist";
import { handoverLeadId } from "../../lib/handoverSteps";
import "../../styles/fb-12-handover.css";
/**
 * The club checklist inside the handover (option A, Juanxi 2026-11-30; docs/feedback-fix/HANDOVER_CHECKLIST_CONTRACT.md §4): the
 * role's items from the Settings → Onboarding template, as the one-on-one's outline ("Go through these together") in step 4. It
 * stays in step 4 when the step is done and after the handover (reopen step 4), and ticking is optional and never blocks a step.
 * A handover with no copy yet shows the template's items live; the first tick saves the copy (checklistItems).
 *
 * Only the role's handover lead and its named next officer see it and may tick (mayTickChecklist); everyone else sees nothing.
 * Loaded with the role page chunk (RolePage and LearnSteps import it), never in the entry bundle.
 *
 * Titles and module names are club text and are never recorded with screen events: each checkbox carries a fixed
 * `data-log-name`, and the list uses no fieldset, legend or role="group" (whose name would be recorded as the checkbox's group).
 */
/** Consecutive items of one module, in list order (the list keeps the template's order, so a module is one run). */
function byModule(list) {
    const out = [];
    for (const item of list) {
        const last = out[out.length - 1];
        if (last && last.module === item.module)
            last.items.push(item);
        else
            out.push({ module: item.module, items: [item] });
    }
    return out;
}
export function ClubChecklist({ roleId }) {
    const { state, dispatch } = useStore();
    const uid = useId();
    const r = state.handoffRoles.find(h => h.roleId === roleId);
    const list = checklistItems(state, roleId);
    if (!r?.incomingId)
        return null;
    if (!list.length) {
        // The template gives this role nothing: only the lead is told where it lives. The next officer sees nothing.
        const isLead = !!state.viewerId && state.viewerId === handoverLeadId(state, roleId);
        return isLead ? _jsxs("p", { className: "small muted", "data-testid": "club-checklist-setup", children: ["Set up a club checklist in ", _jsx(Link, { to: "/settings?tab=onboarding", children: "Settings \u2192 Onboarding" }), "."] }) : null;
    }
    if (!mayTickChecklist(state, roleId))
        return null;
    const tick = (itemId, done) => dispatch({ type: "handoffAction", action: { kind: "checklistTick", roleId, itemId, done } });
    const done = list.filter(i => !!i.doneOn).length;
    const titleId = `${uid}-title`;
    return _jsxs("section", { className: "hc-list", "aria-labelledby": titleId, "data-testid": "club-checklist", children: [_jsxs("div", { className: "hc-list-head", children: [_jsx("h3", { className: "hc-list-h", id: titleId, children: "Go through these together" }), _jsxs("span", { className: "hc-count", "data-testid": "club-checklist-count", children: [done, " of ", list.length] })] }), byModule(list).map((group, g) => _jsxs("div", { className: "hc-module", children: [group.module && _jsx("h4", { className: "hc-module-h", children: group.module }), _jsx("ul", { className: "hc-items", children: group.items.map(item => {
                            const whenId = `${uid}-when-${item.id}`;
                            const when = item.when !== "none" ? WHEN_LABEL[item.when] : null;
                            return _jsx("li", { className: "hc-item", "data-done": item.doneOn ? "true" : undefined, children: _jsxs("label", { children: [_jsx("input", { type: "checkbox", "data-log-name": "handover-checklist-item", checked: !!item.doneOn, "aria-describedby": when ? whenId : undefined, onChange: e => tick(item.id, e.currentTarget.checked) }), _jsx("span", { className: "hc-title", children: item.title }), when && _jsx("span", { className: "hc-when", id: whenId, "aria-hidden": "true", children: when })] }) }, item.id);
                        }) })] }, `${g}-${group.module}`))] });
}
export default ClubChecklist;
