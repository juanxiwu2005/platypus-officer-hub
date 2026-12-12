import { describe, expect, it } from "vitest"
import { dragOffsets, dropIndex, moveItem } from "./conditionDrag"

// Four 40px rows with a 4px gap: tops at 0, 44, 88, 132.
const rows = [0, 44, 88, 132].map(top => ({ top, height: 40 }))

describe("Manage conditions drag math", () => {
  it("moves one item and leaves bad positions alone", () => {
    expect(moveItem(["a", "b", "c", "d"], 3, 0)).toEqual(["d", "a", "b", "c"])
    expect(moveItem(["a", "b", "c", "d"], 0, 2)).toEqual(["b", "c", "a", "d"])
    expect(moveItem(["a", "b"], 0, 5)).toEqual(["a", "b"])
    expect(moveItem(["a", "b"], 1, 1)).toEqual(["a", "b"])
  })
  it("lands once the dragged row's centre passes a neighbour's centre", () => {
    expect(dropIndex(rows, 1, 0)).toBe(1)
    expect(dropIndex(rows, 1, 20)).toBe(1)
    expect(dropIndex(rows, 1, 50)).toBe(2)
    expect(dropIndex(rows, 1, 400)).toBe(3)
    expect(dropIndex(rows, 2, -50)).toBe(1)
    expect(dropIndex(rows, 2, -400)).toBe(0)
    // Dropped exactly on a neighbour's middle (as a pointer released over that row would be).
    expect(dropIndex(rows, 1, -44)).toBe(0)
    expect(dropIndex(rows, 1, 44)).toBe(2)
    // Within a pixel of that middle still counts; a few pixels short does not.
    expect(dropIndex(rows, 1, -43.4)).toBe(0)
    expect(dropIndex(rows, 1, 43.4)).toBe(2)
    expect(dropIndex(rows, 1, 40)).toBe(1)
  })
  it("follows the pointer and opens a gap by moving the rows in between by one row", () => {
    expect(dragOffsets(rows, 0, 2, 95)).toEqual([95, -44, -44, 0])
    expect(dragOffsets(rows, 3, 1, -90)).toEqual([0, 44, 44, -90])
    expect(dragOffsets(rows, 1, 1, 10)).toEqual([0, 10, 0, 0])
  })
})
