import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { isolateDialog, trapTabKey } from "../../lib/focus";
import "./workflowLibrary.css";
/** Small modal confirmation: focus moves in, Tab stays inside, Escape cancels and focus returns to the opener. */
export function ConfirmDialog({ title, message, confirmLabel, onConfirm, onCancel }) {
    const box = useRef(null), cancelButton = useRef(null);
    const id = useId();
    const cancel = useRef(onCancel);
    useEffect(() => { cancel.current = onCancel; }, [onCancel]);
    useEffect(() => {
        const dialog = box.current;
        if (!dialog)
            return;
        const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        const restore = isolateDialog(dialog);
        cancelButton.current?.focus();
        const keys = (event) => {
            trapTabKey(event, dialog);
            if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                cancel.current();
            }
        };
        document.addEventListener("keydown", keys, true);
        return () => { document.removeEventListener("keydown", keys, true); restore(); if (opener?.isConnected)
            opener.focus(); };
    }, []);
    // Portalled to <body> so no transformed ancestor can trap the fixed backdrop.
    return createPortal(_jsx("div", { className: "wfl-dialog-backdrop", onClick: event => { if (event.currentTarget === event.target)
            onCancel(); }, children: _jsxs("div", { className: "wfl-dialog card", ref: box, role: "dialog", "aria-modal": "true", "aria-labelledby": `${id}-title`, "aria-describedby": `${id}-text`, children: [_jsx("h3", { id: `${id}-title`, children: title }), _jsx("p", { id: `${id}-text`, children: message }), _jsxs("div", { className: "action-row wfl-dialog-actions", children: [_jsx("button", { type: "button", className: "btn btn-primary", onClick: onConfirm, children: confirmLabel }), _jsx("button", { type: "button", className: "btn", ref: cancelButton, onClick: onCancel, children: "Cancel" })] })] }) }), document.body);
}
