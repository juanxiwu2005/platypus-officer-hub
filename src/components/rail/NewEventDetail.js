import { jsx as _jsx } from "react/jsx-runtime";
import { useEffect, useMemo, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useStore } from "../../data/store";
import { newEventForm } from "../../lib/assistant";
import { findWorkflowTemplateVersion } from "../../data/workflowTemplates";
import { useRail } from "./RailContext";
import { eventFromForm, PlanForm } from "./PlanForm";
/*
 * "+ New event" in Details (Events design A v2, Juanxi 2026-12-02): the empty form opens on the right, Create event makes the
 * event at once through the same store path as a reviewed change (draftChanges, then reviewChange "applied"), and the same
 * panel then shows the new event's Details with Undo. Discard closes the form; nothing was saved. Loaded on demand.
 */
export default function NewEventDetail({ n }) {
    const { dispatch, getState } = useStore();
    const rail = useRail();
    const navigate = useNavigate();
    const name = useRef(null);
    // Each press of "+ New event" starts a fresh form and puts focus on its first field.
    const card = useMemo(() => newEventForm(), [n]);
    useEffect(() => { name.current?.focus(); }, [n]);
    return _jsx("section", { className: "new-event-detail", "aria-label": "New event", "data-testid": "new-event-detail", children: _jsx(PlanForm, { card: card, mode: { submitLabel: "Create event", onDiscard: rail.closeDetail, nameRef: name }, onDone: (c, workflowChoice, teamLeads) => {
                const id = `change-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
                const plan = eventFromForm(getState(), c, workflowChoice, id, teamLeads);
                if ("error" in plan)
                    return plan.error;
                dispatch({ type: "draftChanges", changeSet: plan.changeSet });
                dispatch({ type: "reviewChange", id, index: 0, decision: "applied", op: plan.op, human: plan.human });
                const eventId = `${id}:0`;
                const now = getState();
                if (!now.events.some(e => e.id === eventId))
                    return "This event could not be saved in this browser. Try again.";
                // The plan check runs in Ask as before, but Details stays in front with the new event.
                const version = workflowChoice && findWorkflowTemplateVersion(now, workflowChoice.templateId, workflowChoice.templateVersion);
                if (version?.kind !== "custom")
                    rail.requestReview(eventId, true);
                navigate(`/events?event=${encodeURIComponent(eventId)}`);
                setTimeout(() => rail.show({ kind: "event", eventId, created: id }), 0);
                return null;
            } }, card.id) });
}
