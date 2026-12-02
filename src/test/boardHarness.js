import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { useRail } from "../components/rail/RailContext";
import BoardItemDetail from "../reminders/BoardItemDetail";
import { ReminderHistoryPanel } from "../reminders/DigestPanel";
/**
 * The home page's rail Details for tests (traffic-light board, 2026-12-02): a board item or History, without the rest of the
 * rail (Ask needs a server). Close details stands in for the rail's ✕.
 */
export function BoardDetails() {
    const r = useRail();
    const close = _jsx("button", { type: "button", onClick: r.closeDetail, children: "Close details" });
    if (r.detail?.kind === "reminderItem")
        return _jsxs("div", { "data-testid": "test-details", children: [close, _jsx(BoardItemDetail, { id: r.detail.id }, r.detail.id)] });
    if (r.detail?.kind === "reminderHistory")
        return _jsxs("div", { "data-testid": "test-details", children: [close, _jsx(ReminderHistoryPanel, {})] });
    return r.detail ? _jsxs("p", { "data-testid": "other-detail", children: [r.detail.kind, ":", "id" in r.detail ? r.detail.id : ""] }) : null;
}
const tileOf = (recipientId) => [...document.querySelectorAll(`[data-testid="rq-tile"][data-recipient="${recipientId}"]`)]
    .sort((a, b) => Number(b.dataset.item.startsWith("mail:")) - Number(a.dataset.item.startsWith("mail:")))[0];
/** Opens one light (only one is open at a time, so this folds the others), so its tiles can be pressed. */
export function openBand(band) {
    const b = document.querySelector(`[data-testid="band-toggle-${band}"]`);
    if (b && !b.disabled && b.getAttribute("aria-expanded") === "false")
        fireEvent.click(b);
}
/** Opens each light in turn until `find` sees the tile it looks for. */
function findTile(find) {
    let tile = find();
    for (const band of ["red", "amber", "green"]) {
        if (tile)
            break;
        openBand(band);
        tile = find();
    }
    return tile;
}
/** Presses a person's email tile and waits for that email's Details (the person's row, always open). */
export async function openEmail(recipientId) {
    const tile = findTile(() => tileOf(recipientId));
    if (!tile)
        throw new Error(`No email tile for ${recipientId}`);
    fireEvent.click(tile);
    return waitFor(() => {
        const row = document.querySelector(`[data-testid="board-detail"] [data-testid="rq-person"][data-recipient="${recipientId}"]`);
        if (!row)
            throw new Error("Email not open yet");
        return row;
    });
}
/** Presses a task's tile (red or amber) and returns its Details. */
export async function openTask(nodeId) {
    const tile = findTile(() => document.querySelector(`[data-testid="rq-tile"][data-node="${nodeId}"]`));
    if (!tile)
        throw new Error(`No tile for ${nodeId}`);
    fireEvent.click(tile);
    return waitFor(() => {
        const detail = document.querySelector(`[data-testid="board-detail"][data-item$=":${nodeId}"]`);
        if (!detail)
            throw new Error("Details not open yet");
        return detail;
    });
}
export const closeDetails = () => fireEvent.click(screen.getByRole("button", { name: "Close details" }));
