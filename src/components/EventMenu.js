import { jsx as _jsx } from "react/jsx-runtime";
import { useEffect, useRef } from "react";
import { useStore } from "../data/store";
import { canChangeEvent, eventBlocked } from "../data/changeReview";
import { eventKind, mayEditEvent } from "../data/eventLifecycle";
import { useRail } from "./rail/RailContext";
export function EventMenu({ at, onChoose, onClose }) {
    const { state, dispatch } = useStore();
    const rail = useRail();
    const list = useRef(null);
    const event = state.events.find(e => e.id === at.eventId);
    const enabled = () => [...(list.current?.querySelectorAll("[role=menuitem]:not([disabled])") ?? [])];
    useEffect(() => {
        enabled()[0]?.focus();
        const outside = (e) => { if (!list.current?.contains(e.target))
            onClose(false); };
        const away = () => onClose(false);
        document.addEventListener("pointerdown", outside);
        window.addEventListener("resize", away);
        window.addEventListener("scroll", away, true);
        return () => { document.removeEventListener("pointerdown", outside); window.removeEventListener("resize", away); window.removeEventListener("scroll", away, true); };
    }, [at.eventId, at.x, at.y]);
    if (!event)
        return null;
    const kind = eventKind(state, event);
    const may = canChangeEvent(state);
    const why = may ? undefined : eventBlocked(state, "change") ?? undefined;
    const open = (action) => { onChoose(event.id); rail.show({ kind: "event", eventId: event.id, action, at: Date.now() }); };
    const items = [
        { id: "edit", label: "Edit", disabled: !mayEditEvent(state, kind), hint: kind === "cancelled" || kind === "archived" ? "Restore or unarchive the event to edit it." : why, run: () => open("edit") },
        kind === "cancelled"
            ? { id: "restore", label: "Restore", disabled: !may, hint: why, run: () => dispatch({ type: "restoreEvent", id: event.id }) }
            : { id: "cancel", label: "Cancel", disabled: !may || kind !== "upcoming", hint: why ?? (kind !== "upcoming" ? "Only an upcoming event can be cancelled." : undefined), run: () => open("cancel") },
        { id: "delete", label: "Delete", disabled: !may, hint: why, run: () => open("delete") },
        kind === "archived"
            ? { id: "unarchive", label: "Unarchive", disabled: !may, hint: why, run: () => { dispatch({ type: "unarchiveEvent", id: event.id }); onChoose(event.id); } }
            : { id: "archive", label: "Archive", disabled: !may || kind === "upcoming", hint: why ?? (kind === "upcoming" ? "Only a held or cancelled event can be archived." : undefined), run: () => { dispatch({ type: "archiveEvent", id: event.id }); onChoose(event.id); } },
    ];
    const onKey = (e) => {
        if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            onClose(true);
            return;
        }
        if (e.key === "Tab") {
            onClose(false);
            return;
        }
        const buttons = enabled();
        if (!buttons.length)
            return;
        const i = buttons.indexOf(document.activeElement);
        const next = e.key === "ArrowDown" ? (i + 1) % buttons.length : e.key === "ArrowUp" ? (i - 1 + buttons.length) % buttons.length : e.key === "Home" ? 0 : e.key === "End" ? buttons.length - 1 : -1;
        if (next < 0)
            return;
        e.preventDefault();
        buttons[next].focus();
    };
    // Kept inside the window: the menu opens down and right of the pointer unless that would run off the edge.
    const left = Math.max(8, Math.min(at.x, window.innerWidth - 200));
    const top = Math.max(8, Math.min(at.y, window.innerHeight - 200));
    return _jsx("div", { ref: list, role: "menu", "aria-label": `${event.name} actions`, className: "event-menu", "data-testid": "event-menu", style: { left, top }, onKeyDown: onKey, onContextMenu: e => e.preventDefault(), children: items.map(item => _jsx("button", { type: "button", role: "menuitem", className: `event-menu-item${item.id === "delete" ? " late-text" : ""}`, "data-testid": `event-menu-${item.id}`, disabled: item.disabled, title: item.disabled ? item.hint : undefined, onClick: () => { onClose(false); item.run(); }, children: item.label }, item.id)) });
}
