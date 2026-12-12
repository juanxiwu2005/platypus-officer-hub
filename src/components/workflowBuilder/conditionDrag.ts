/* Pure math for dragging a row in the Manage conditions list: where it lands and how far its neighbours step aside. */

export interface RowBox { top: number; height: number }

/** The list with the item at `from` moved to `to`. Out-of-range or equal positions return the list unchanged. */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  if (from < 0 || from >= list.length || to < 0 || to >= list.length || from === to) return [...list]
  const next = [...list]
  const [item] = next.splice(from, 1)
  next.splice(to, 0, item)
  return next
}

/** Where the dragged row lands: its centre, moved by `dy`, reaches the centre of each row it crosses. */
export function dropIndex(rows: readonly RowBox[], index: number, dy: number): number {
  const row = rows[index]
  if (!row) return index
  const centre = row.top + row.height / 2 + dy
  let target = index
  // Reaching a neighbour's centre is enough, so a drop straight onto a row's middle lands there. A pixel of slack absorbs the
  // sub-pixel difference between the handle's centre and its row's centre.
  const slack = 1
  for (let i = index + 1; i < rows.length && centre >= rows[i].top + rows[i].height / 2 - slack; i++) target = i
  for (let i = index - 1; i >= 0 && centre <= rows[i].top + rows[i].height / 2 + slack; i--) target = i
  return target
}

/**
 * How far each row moves while one is dragged: the dragged row follows the pointer, and the rows between its old and new place
 * step by one row height (plus the gap between rows) to open a space for it.
 */
export function dragOffsets(rows: readonly RowBox[], index: number, target: number, dy: number): number[] {
  const row = rows[index]
  if (!row) return rows.map(() => 0)
  const step = index + 1 < rows.length ? rows[index + 1].top - row.top : index > 0 ? row.top - rows[index - 1].top : row.height
  return rows.map((_, i) => {
    if (i === index) return dy
    if (target > index && i > index && i <= target) return -step
    if (target < index && i < index && i >= target) return step
    return 0
  })
}
