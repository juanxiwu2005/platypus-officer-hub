import { afterEach, describe, expect, it, vi } from "vitest"
import { useState } from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { ConfirmDialog } from "./ConfirmDialog"

afterEach(cleanup)
function Harness({ onConfirm }: { onConfirm: () => void }) {
  const [open, setOpen] = useState(false)
  return <div>
    <button type="button" onClick={() => setOpen(true)}>More</button>
    {open && <ConfirmDialog title="Discard draft" message="Discard this draft? The editor goes back to Version 2." confirmLabel="Discard draft" onConfirm={() => { onConfirm(); setOpen(false) }} onCancel={() => setOpen(false)} />}
  </div>
}

describe("confirmation dialog", () => {
  it("is a labelled modal dialog that takes focus and returns it on Escape", () => {
    const confirm = vi.fn()
    render(<Harness onConfirm={confirm} />)
    const opener = screen.getByRole("button", { name: "More" })
    opener.focus(); fireEvent.click(opener)
    const dialog = screen.getByRole("dialog", { name: "Discard draft" })
    expect(dialog.getAttribute("aria-modal")).toBe("true")
    expect(dialog.textContent).toContain("goes back to Version 2")
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" }))
    fireEvent.keyDown(document.activeElement!, { key: "Escape" })
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(confirm).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(opener)
  })

  it("returns focus through a nested confirmation to the original workflow menu", () => {
    function Nested() {
      const [manage, setManage] = useState(false), [restore, setRestore] = useState(false)
      return <div>
        <button type="button" onClick={() => setManage(true)}>Workflow actions</button>
        {manage && <ConfirmDialog title="Manage versions" cancelLabel="Close versions" onCancel={() => setManage(false)}>
          <button type="button" onClick={() => setRestore(true)}>Restore version</button>
        </ConfirmDialog>}
        {restore && <ConfirmDialog title="Restore to draft?" confirmLabel="Restore" onConfirm={() => setRestore(false)} onCancel={() => setRestore(false)} />}
      </div>
    }
    render(<Nested />)
    const opener = screen.getByRole("button", { name: "Workflow actions" })
    opener.focus()
    fireEvent.click(opener)
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Manage versions" }))
    const restore = screen.getByRole("button", { name: "Restore version" })
    restore.focus()
    fireEvent.click(restore)
    fireEvent.keyDown(screen.getByRole("button", { name: "Cancel" }), { key: "Escape" })
    expect(screen.getByRole("dialog", { name: "Manage versions" })).toBeTruthy()
    expect(screen.queryByRole("dialog", { name: "Restore to draft?" })).toBeNull()
    expect(document.activeElement).toBe(restore)
    fireEvent.keyDown(restore, { key: "Escape" })
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(document.activeElement).toBe(opener)
  })

  it("confirms once and closes", () => {
    const confirm = vi.fn()
    render(<Harness onConfirm={confirm} />)
    const opener = screen.getByRole("button", { name: "More" })
    opener.focus(); fireEvent.click(opener)
    fireEvent.click(screen.getByRole("button", { name: "Discard draft" }))
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(document.activeElement).toBe(opener)
  })
})
