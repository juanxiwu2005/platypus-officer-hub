import { afterEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import type { StepTemplate } from "../../data/types"
import type { BuilderSnapshot } from "./model"
import { ManageConditionsDialog } from "./ManageConditionsDialog"

const step = (key: string, extra: Partial<StepTemplate> = {}): StepTemplate => ({ key, title: `Task ${key}`, fn: "programs", phase: "prepare", estDays: 1, tier: "light", why: "Fictional step.", source: "Created by the club", custom: true, placement: { branchId: "main", order: 0 }, stepKind: "situation", ...extra })
const snapshot: BuilderSnapshot = { stepTeams: {}, customConditions: [{ id: "cc-1", label: "Livestreamed" }], steps: [step("a", { cond: "speaker" }), step("b", { cond: "speaker" }), step("c", { customCond: "cc-1" })] }

function open(initial = snapshot) {
  const onChange = vi.fn((next: BuilderSnapshot) => { void next; return true })
  const onClose = vi.fn()
  render(<ManageConditionsDialog snapshot={initial} policy="custom" onChange={onChange} onClose={onClose} />)
  const dialog = () => within(screen.getByRole("dialog", { name: "Manage conditions" }))
  const names = () => dialog().getAllByRole("listitem").filter(item => item.dataset.conditionId).map(item => item.dataset.conditionId)
  const save = () => fireEvent.click(dialog().getByRole("button", { name: "Save conditions" }))
  const saved = () => onChange.mock.calls.at(-1)![0]
  return { dialog, names, save, saved, onChange, onClose }
}
afterEach(() => { cleanup(); document.body.style.overflow = "" })

describe("Manage conditions dialog", () => {
  it("locks page scrolling while open and gives it back on close", () => {
    document.body.style.overflow = "auto"
    const { onClose } = open()
    expect(document.body.style.overflow).toBe("hidden")
    fireEvent.keyDown(document.activeElement!, { key: "Escape" })
    expect(onClose).toHaveBeenCalled()
    cleanup()
    expect(document.body.style.overflow).toBe("auto")
  })

  it("deletes a built-in question after a confirmation, moves its tasks, and can undo", () => {
    const { dialog, names, save, saved } = open()
    expect(names()).toContain("speaker")
    fireEvent.click(dialog().getByRole("button", { name: "Delete Guest speaker or performer" }))
    const confirm = within(screen.getByRole("dialog", { name: "Delete “Guest speaker or performer”?" }))
    expect(confirm.getByText("2 tasks use this question: Task a, Task b.")).toBeTruthy()
    // Escape in the confirmation closes only the confirmation.
    fireEvent.keyDown(document.activeElement!, { key: "Escape" })
    expect(screen.queryByRole("dialog", { name: "Delete “Guest speaker or performer”?" })).toBeNull()
    expect(screen.getByRole("dialog", { name: "Manage conditions" })).toBeTruthy()

    fireEvent.click(dialog().getByRole("button", { name: "Delete Guest speaker or performer" }))
    const again = within(screen.getByRole("dialog", { name: "Delete “Guest speaker or performer”?" }))
    fireEvent.change(again.getByLabelText("For tasks using this question"), { target: { value: "custom:cc-1" } })
    fireEvent.click(again.getByRole("button", { name: "Delete question" }))
    expect(names()).not.toContain("speaker")
    expect(dialog().getAllByText("Deleted “Guest speaker or performer”. 2 tasks now use “Livestreamed”.").length).toBeGreaterThan(0)
    const undo = dialog().getByRole("button", { name: "Undo" })
    expect(document.activeElement).toBe(undo)
    fireEvent.click(undo)
    expect(names()).toContain("speaker")
    expect(dialog().queryByRole("button", { name: "Undo" })).toBeNull()
    // With nothing changed the button reads Done again.
    expect(dialog().getByRole("button", { name: "Done" })).toBeTruthy()

    fireEvent.click(dialog().getByRole("button", { name: "Delete Guest speaker or performer" }))
    fireEvent.click(within(screen.getByRole("dialog", { name: "Delete “Guest speaker or performer”?" })).getByRole("button", { name: "Delete question" }))
    save()
    expect(saved().steps.map(item => item.cond)).toEqual([undefined, undefined, undefined])
    expect(saved().eventQuestionSettings?.find(row => row.id === "speaker")).toMatchObject({ removed: true })
  })

  it("explains why a question a school task uses cannot be deleted", () => {
    const { dialog } = open({ ...snapshot, steps: [...snapshot.steps, step("asu", { title: "Book the venue", cond: "food", ruleIds: ["R01"] })] })
    fireEvent.click(dialog().getByRole("button", { name: "Delete Food" }))
    const info = within(screen.getByRole("dialog", { name: "Delete “Food”?" }))
    expect(info.getByText(/can't be deleted.*Book the venue/)).toBeTruthy()
    expect(info.queryByRole("button", { name: "Delete question" })).toBeNull()
  })

  it("renames a custom question in place: Enter saves, Escape cancels without closing the dialog", () => {
    const { dialog, save, saved, onClose } = open()
    expect(dialog().queryByRole("button", { name: "Rename Food" })).toBeNull()
    fireEvent.click(dialog().getByRole("button", { name: "Rename Livestreamed" }))
    const field = dialog().getByLabelText("Name of Livestreamed")
    expect(document.activeElement).toBe(field)
    fireEvent.change(field, { target: { value: "Ignored name" } })
    fireEvent.keyDown(field, { key: "Escape" })
    expect(onClose).not.toHaveBeenCalled()
    expect(dialog().getByRole("button", { name: "Rename Livestreamed" })).toBe(document.activeElement)
    fireEvent.click(dialog().getByRole("button", { name: "Rename Livestreamed" }))
    fireEvent.change(dialog().getByLabelText("Name of Livestreamed"), { target: { value: "Food" } })
    fireEvent.keyDown(dialog().getByLabelText("Name of Livestreamed"), { key: "Enter" })
    expect(dialog().getByRole("alert").textContent).toMatch(/existing event question/)
    fireEvent.change(dialog().getByLabelText("Name of Livestreamed"), { target: { value: "Streamed online" } })
    fireEvent.blur(dialog().getByLabelText("Name of Livestreamed"))
    save()
    expect(saved().customConditions).toEqual([{ id: "cc-1", label: "Streamed online" }])
  })

  it("reorders by dragging a row past its neighbours, and with the arrow buttons", () => {
    const { dialog, names, save, saved } = open()
    const rows = dialog().getAllByRole("listitem").filter(item => item.dataset.conditionId)
    rows.forEach((item, index) => { item.getBoundingClientRect = () => ({ top: index * 44, height: 40, bottom: index * 44 + 40, left: 0, right: 600, width: 600, x: 0, y: index * 44, toJSON: () => ({}) }) })
    const handle = rows[2].querySelector<HTMLElement>("[data-drag-handle]")!
    expect(names().slice(0, 3)).toEqual(["food", "funding", "speaker"])
    fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientY: 108 })
    act(() => { fireEvent.pointerMove(handle, { pointerId: 1, clientY: 10 }) })
    expect(rows[2].className).toContain("is-dragging")
    expect(rows[0].style.getPropertyValue("--wfb-drag-y")).toBe("44px")
    expect(rows[1].style.getPropertyValue("--wfb-drag-y")).toBe("44px")
    fireEvent.pointerUp(handle, { pointerId: 1, clientY: 10 })
    expect(names().slice(0, 3)).toEqual(["speaker", "food", "funding"])
    fireEvent.click(dialog().getByRole("button", { name: "Move Food down" }))
    expect(names().slice(0, 3)).toEqual(["speaker", "funding", "food"])
    save()
    expect(saved().eventQuestionSettings?.slice(0, 3).map(row => row.id)).toEqual(["speaker", "funding", "food"])
  })

  it("restores a deleted built-in question when it is added again by name", () => {
    const { dialog, names } = open()
    fireEvent.click(dialog().getByRole("button", { name: "Delete RSVP registration needed" }))
    fireEvent.click(within(screen.getByRole("dialog", { name: "Delete “RSVP registration needed”?" })).getByRole("button", { name: "Delete question" }))
    expect(names()).not.toContain("rsvp")
    fireEvent.click(dialog().getByRole("button", { name: "Add question" }))
    fireEvent.change(dialog().getByLabelText("Question text"), { target: { value: "RSVP registration needed" } })
    fireEvent.click(dialog().getByRole("button", { name: "Add custom question" }))
    expect(names()).toContain("rsvp")
  })

  it("still restores a deleted built-in question at the limit of questions of your own", () => {
    const twelve = Array.from({ length: 12 }, (_, index) => ({ id: `cc-${index + 1}`, label: `Fictional question ${index + 1}` }))
    const { dialog, names } = open({ ...snapshot, customConditions: twelve })
    fireEvent.click(dialog().getByRole("button", { name: "Delete RSVP registration needed" }))
    fireEvent.click(within(screen.getByRole("dialog", { name: "Delete “RSVP registration needed”?" })).getByRole("button", { name: "Delete question" }))
    fireEvent.click(dialog().getByRole("button", { name: "Add question" }))
    fireEvent.change(dialog().getByLabelText("Question text"), { target: { value: "Bring a banner" } })
    fireEvent.click(dialog().getByRole("button", { name: "Add custom question" }))
    expect(dialog().getByRole("alert").textContent).toBe("You can add up to 12 questions of your own. Delete one first.")
    fireEvent.change(dialog().getByLabelText("Question text"), { target: { value: "RSVP registration needed" } })
    fireEvent.click(dialog().getByRole("button", { name: "Add custom question" }))
    expect(names()).toContain("rsvp")
  })

  it("says which tasks keep another condition of their own instead of moving", () => {
    const { dialog } = open({ ...snapshot, steps: [...snapshot.steps, step("d", { title: "Film the talk", cond: "rsvp", customCond: "cc-1" })] })
    fireEvent.click(dialog().getByRole("button", { name: "Delete Livestreamed" }))
    const confirm = within(screen.getByRole("dialog", { name: "Delete “Livestreamed”?" }))
    fireEvent.change(confirm.getByLabelText("For tasks using this question"), { target: { value: "condition:speaker" } })
    expect(confirm.getByText("Film the talk keeps its other condition instead.")).toBeTruthy()
    fireEvent.click(confirm.getByRole("button", { name: "Delete question" }))
    expect(dialog().getAllByText("Deleted “Livestreamed”. 1 task now uses “Guest speaker or performer”. 1 task keeps its other condition.").length).toBeGreaterThan(0)
  })

  it("Escape during a drag puts the row back and keeps the dialog open", () => {
    const { dialog, names, onClose } = open()
    const rows = dialog().getAllByRole("listitem").filter(item => item.dataset.conditionId)
    rows.forEach((item, index) => { item.getBoundingClientRect = () => ({ top: index * 44, height: 40, bottom: index * 44 + 40, left: 0, right: 600, width: 600, x: 0, y: index * 44, toJSON: () => ({}) }) })
    const handle = rows[2].querySelector<HTMLElement>("[data-drag-handle]")!
    fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientY: 108 })
    act(() => { fireEvent.pointerMove(handle, { pointerId: 1, clientY: 10 }) })
    fireEvent.keyDown(document.activeElement!, { key: "Escape" })
    expect(onClose).not.toHaveBeenCalled()
    expect(rows[2].className).not.toContain("is-dragging")
    expect(rows[0].style.getPropertyValue("--wfb-drag-y")).toBe("0px")
    fireEvent.pointerUp(handle, { pointerId: 1, clientY: 10 })
    expect(names().slice(0, 3)).toEqual(["food", "funding", "speaker"])
  })

  it("lists the school requirements as a plain list", () => {
    const { dialog } = open()
    const school = within(dialog().getByRole("region", { name: "School requirements" }))
    expect(school.getAllByRole("listitem").map(item => item.textContent)).toContain("Venue")
    expect(school.queryByRole("checkbox")).toBeNull()
  })
})
