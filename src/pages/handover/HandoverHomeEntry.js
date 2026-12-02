import { jsx as _jsx } from "react/jsx-runtime";
import { lazy, Suspense, useState } from "react";
import { useStore } from "../../data/store";
import { myHandoverActions, myIncomingRoleId } from "../../lib/handoverSteps";
import { HOME_LEAD_CARD } from "./homeLeadCard";
const HandoverHomeCard = lazy(() => import("./HandoverHomeCard"));
/**
 * The handover's way in from the Reminders home (src/pages/Today.tsx): the next officer's card, and the lead's card with their
 * own handover actions (docs/feedback-fix/HANDOFF_PLACEMENT_CONTRACT.md §4). This part ships in the entry bundle, so it only
 * checks whether the viewer takes a role over or has a lead action (handoverSteps.ts is already in the entry) and loads the
 * cards lazily. Everyone else gets nothing and downloads nothing. Once a viewer has seen the lead card on this visit, it stays
 * mounted after their last action ("done for now"), so focus has a place to land.
 */
export function HandoverHomeEntry() {
    const { state } = useStore();
    const [shownFor, setShownFor] = useState(null);
    const show = !!myIncomingRoleId(state) || (HOME_LEAD_CARD && myHandoverActions(state).some(a => a.lead));
    // Derived state: remembered per viewer, so switching people never carries the card over.
    if (show && state.viewerId && shownFor !== state.viewerId)
        setShownFor(state.viewerId);
    if (!show && (!state.viewerId || shownFor !== state.viewerId))
        return null;
    return _jsx(Suspense, { fallback: null, children: _jsx(HandoverHomeCard, {}) });
}
