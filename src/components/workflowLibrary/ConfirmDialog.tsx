import { useEffect, useId, useRef, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { isolateDialog, trapTabKey } from "../../lib/focus"
import "./workflowLibrary.css"

interface Props {
  title: string
  message?: string
  confirmLabel?: string
  cancelLabel?: string
  wide?: boolean
  danger?: boolean
  busy?: boolean
  children?: ReactNode
  confirmDisabled?: boolean
  onConfirm?: () => void
  onCancel: () => void
}

/** Small modal confirmation: focus moves in, Tab stays inside, Escape cancels and focus returns to the opener. */
export function ConfirmDialog({ title, message, confirmLabel, cancelLabel = "Cancel", wide = false, danger = false, busy = false, children, confirmDisabled, onConfirm, onCancel }: Props) {
  const box = useRef<HTMLDivElement>(null), cancelButton = useRef<HTMLButtonElement>(null), heading = useRef<HTMLHeadingElement>(null)
  const id = useId()
  const cancel = useRef(onCancel)
  useEffect(() => { cancel.current = onCancel }, [onCancel])
  useEffect(() => {
    const dialog = box.current
    if (!dialog) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const restore = isolateDialog(dialog)
    if (confirmLabel) cancelButton.current?.focus()
    else heading.current?.focus()
    const keys = (event: KeyboardEvent) => {
      const front = [...document.querySelectorAll("[aria-modal='true'].wfl-dialog")].at(-1)
      if (front !== dialog) return
      trapTabKey(event, dialog)
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); cancel.current() }
    }
    document.addEventListener("keydown", keys, true)
    return () => { document.removeEventListener("keydown", keys, true); restore(); if (opener?.isConnected) opener.focus() }
  }, [])
  // Portalled to <body> so no transformed ancestor can trap the fixed backdrop.
  return createPortal(<div className="wfl-dialog-backdrop" onClick={event => { if (event.currentTarget === event.target) onCancel() }}>
    <div className={`wfl-dialog card${wide ? " wfl-dialog-wide" : ""}`} ref={box} role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} aria-describedby={message ? `${id}-text` : undefined}>
      <h3 id={`${id}-title`} ref={heading} tabIndex={-1}>{title}</h3>
      {message && <p id={`${id}-text`}>{message}</p>}
      {children}
      <div className="action-row wfl-dialog-actions">
        {confirmLabel && <button type="button" className={danger ? "btn btn-danger" : "btn btn-primary"} disabled={busy || confirmDisabled} onClick={onConfirm}>{confirmLabel}</button>}
        <button type="button" className="btn" ref={cancelButton} disabled={busy} onClick={onCancel}>{cancelLabel}</button>
      </div>
    </div>
  </div>, document.body)
}
