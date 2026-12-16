import { PILOT_SAMPLE_LIMIT, type PilotArea, type PilotSample } from "./contract.ts"

const ACTIVE_WINDOW_MS = 30_000
const MAX_TICK_MS = 5_000

/** Samples coarse time only. When a browser sleeps or throttles, at most one tick is attributed to the prior state. */
export function usageMeter(start: number, area: PilotArea | null, visible: boolean, focused: boolean) {
  let cursor = start
  let lastInput = Number.NEGATIVE_INFINITY
  let current = area
  let shown = 0
  let active = 0
  let opened = true
  const step = (now: number, nextVisible = visible, nextFocused = focused) => {
    const from = Math.max(cursor, now - MAX_TICK_MS)
    const elapsed = Math.max(0, now - from)
    if (current !== null && visible) {
      shown += elapsed
      if (focused) active += Math.max(0, Math.min(now, lastInput + ACTIVE_WINDOW_MS) - from)
    }
    cursor = now
    visible = nextVisible
    focused = nextFocused
  }
  const take = (): Omit<PilotSample, "id"> | null => {
    const seconds = Math.min(PILOT_SAMPLE_LIMIT, Math.floor(shown / 1_000))
    if (!current || seconds < 1) return null
    const sample = { area: current, visible: seconds, active: Math.min(seconds, Math.floor(active / 1_000)), opened }
    shown = 0
    active = 0
    opened = false
    return sample
  }
  return {
    step,
    input(now: number) { step(now); lastInput = now },
    take,
    route(now: number, next: PilotArea | null) {
      if (current === next) return null
      step(now)
      const sample = take()
      shown = 0
      active = 0
      opened = true
      current = next
      return sample
    },
  }
}
