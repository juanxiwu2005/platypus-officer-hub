import type { DemoState, Node, Tier } from "../data/types"
import { needsUsgApproval } from "./eventBudget"
import { DEFAULT_PERSONAL_BUFFER, computeSchedule, forecastClock, personalBuffer, topoOrder } from "./schedule"

export const FORECAST_RUNS = 1000
export const EFFORT: Record<Tier, [number, number]> = { light: [1, 2], medium: [3, 5], heavy: [5, 10] }
export const FORECAST_ASSUMPTIONS = [
  "Light tasks take 1–2 working days, medium 3–5, heavy 5–10.",
  "Open work starts after the steps it waits for. Finals and breaks are skipped.",
  "Pending ASU approvals get the ASU lead time plus 2–4 working days.",
  "A first USG funding request needs at least 6–8 weeks. From planning experience, not official data.",
  "Extra days never count toward contributions. Percentages are estimates, not a guarantee. Steps with no owner count as unresolved.",
]
export type ForecastColor = "green" | "yellow" | "red"
export const forecastColor = (p: number): ForecastColor => p >= .8 ? "green" : p >= .5 ? "yellow" : "red"
export interface ForecastResult { nodeId: string; probability: number; color: ForecastColor; reasons: string[]; runs: number }
export interface Forecast { nodes: Record<string, ForecastResult>; events: Record<string, ForecastResult> }
function random(seed: number) {
  let x = seed >>> 0
  return () => { x += 0x6D2B79F5; let t = x; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296 }
}
/** Pure, stable ordering and seed; never mutates state, dates, contributions or profiles. */
export function computeForecast(state: DemoState, seed = 20261022): Forecast {
  const schedule = computeSchedule(state)
  const { order, looped } = topoOrder([...state.nodes].sort((a,b) => a.id.localeCompare(b.id)))
  const invalid = new Set([...looped.map(n => n.id), ...state.nodes.filter(n=>n.dependsOn.includes(n.id)).map(n=>n.id)])
  const byId = new Map(state.nodes.map(n => [n.id,n]))
  const hit: Record<string, number> = Object.fromEntries(order.map(n => [n.id,0]))
  const rng = random(seed)
  const draw = (lo: number, hi: number) => lo + Math.floor(rng() * (hi-lo+1))
  const clock = forecastClock(state)
  const blockedDate = "9999-12-31"
  const bufferByOwner = new Map<string, number>()
  // Keep the same simulation order and random draws. Prepare facts that do not vary by run once.
  const tasks = order.flatMap(node => {
    const plan = schedule.nodes[node.id]
    if (!plan) return []
    const ownerId = node.ownerId
    // A task nobody has taken yet is forecast on ASU business days, as if it were taken today (Juanxi 2026-12-11): it needs an
    // owner, which its reason says, but it is not at risk for that alone. Its colour stops at yellow below.
    const unresolved = invalid.has(node.id) || node.dependsOn.some(id => !byId.has(id))
    const event = state.events.find(item => item.id === node.eventId)
    const calibrated = !!node.timing && event?.workflowRun?.snapshot.teamExecution !== "sequential"
    let buffer = 0
    if (ownerId && !unresolved && node.status !== "done") {
      let personal = bufferByOwner.get(ownerId)
      if (personal === undefined) {
        personal = personalBuffer(state, state.people.find(person => person.id === ownerId)).days
        bufferByOwner.set(ownerId, personal)
      }
      buffer = calibrated ? (node.phase === "close" ? 0 : Math.max(0, personal - DEFAULT_PERSONAL_BUFFER)) : personal
    }
    let earliest = state.today
    if (node.phase === "close" && event) {
      if (event.date > earliest) earliest = event.date
      if (calibrated && plan.latestStart > earliest) earliest = plan.latestStart
    }
    // Submission probability is measured before the approval wait. Dependent tasks see the wait.
    const fundingApproval = event && (node.stepKey === "usg" || node.stepKey === "usgspeaker")
      ? needsUsgApproval(state, event, node.stepKey) : false
    const foodWait = node.status === "waiting" && (node.stepKey === "foodex" || node.stepKey === "permit")
    return [{
      node, deadline: plan.club, unresolved, earliest, effort: buffer - Number(calibrated),
      completed: node.status === "done" ? node.completedOn ?? node.lastUpdate ?? state.today : null,
      waitForFunding: fundingApproval,
      foodApproval: foodWait ? { node: { ...node, ownerId: null }, lead: node.stepKey === "permit" ? 7 : 10 } : null,
    }]
  })
  for (let run = 0; run < FORECAST_RUNS; run++) {
    const available: Record<string, string> = {}
    for (const task of tasks) {
      const { node, deadline, completed } = task
      if (completed !== null) {
        available[node.id] = task.waitForFunding ? clock(node, completed, 0, draw(42, 56)) : completed
        if (completed <= deadline) hit[node.id]++
        continue
      }
      if (task.unresolved || node.dependsOn.some(id => available[id] === blockedDate)) {
        available[node.id] = blockedDate
        continue
      }
      let start = task.earliest
      for (const id of node.dependsOn) {
        const end = available[id] ?? blockedDate
        if (end > start) start = end
      }
      // An unknown tier in old or hand-made data counts as light work instead of stopping the forecast for everyone (E3).
      const [lo, hi] = EFFORT[node.tier] ?? EFFORT.light
      const delay = node.status === "blocked" ? 3 : node.status === "waiting" ? draw(1, 3) : 0
      const finish = clock(node, start, draw(lo, hi) + task.effort + delay)
      if (finish <= deadline) hit[node.id]++
      available[node.id] = finish
      if (task.waitForFunding) available[node.id] = clock(node, finish, 0, draw(42, 56))
      else if (task.foodApproval) available[node.id] = clock(task.foodApproval.node, finish, task.foodApproval.lead + draw(2, 4))
    }
  }
  const nodes: Forecast["nodes"] = {}
  for (const n of order) {
    const probability = hit[n.id]/FORECAST_RUNS
    const reasons: string[] = []
    if (!n.ownerId) reasons.push("No officer has taken ownership yet.")
    if (invalid.has(n.id)) reasons.push("A dependency loop needs to be resolved.")
    if (n.dependsOn.some(id => !byId.has(id))) reasons.push("A dependency is missing.")
    if (schedule.nodes[n.id]?.club < state.today && n.status !== "done") reasons.push("The club deadline has already passed.")
    const pending = n.dependsOn.map(id=>byId.get(id)).filter((x): x is Node => !!x && x.status !== "done")
    if (pending.length) reasons.push(`Waiting for upstream: ${pending[0].title}.`)
    if (n.status === "waiting") reasons.push(`Waiting on ${n.waitingOn || "an external reply"}.`)
    if (n.status === "blocked") reasons.push("The owner has asked for help.")
    if (probability < .8) reasons.push("The remaining work and dependencies leave little time before the club deadline.")
    if (!reasons.length) reasons.push("The remaining steps fit within the current planning window.")
    const color = forecastColor(probability)
    nodes[n.id] = { nodeId:n.id, probability, color: !n.ownerId && color === "red" && n.status !== "done" ? "yellow" : color, reasons:reasons.slice(0,2), runs:FORECAST_RUNS }
  }
  const events: Forecast["events"] = {}
  for (const e of state.events) {
    const critical = state.nodes.filter(n=>n.eventId===e.id && n.phase!=="close" && n.status!=="done").map(n=>nodes[n.id]).filter(Boolean).sort((a,b)=>a.probability-b.probability || a.nodeId.localeCompare(b.nodeId))
    events[e.id] = critical[0] ?? { nodeId:"", probability:1,color:"green",reasons:["All pre-event steps are complete."],runs:FORECAST_RUNS }
  }
  return { nodes,events }
}
/**
 * The app's single forecast source: one computeForecast per state object, shared by pages, the AI
 * snapshot and the assistant. The store never mutates a state in place (every change makes a new
 * object), so the object itself is a safe cache key, and old states are garbage-collected.
 */
const cache = new WeakMap<DemoState, Forecast>()
export function forecastFor(state: DemoState): Forecast {
  let f = cache.get(state)
  if (!f) { f = computeForecast(state); cache.set(state, f) }
  return f
}
export function forecastQueue(state: DemoState, forecast: Forecast) {
  return state.nodes.filter(n=>n.status!=="done" && forecast.nodes[n.id]?.probability < .8)
    .sort((a,b)=>forecast.nodes[a.id].probability-forecast.nodes[b.id].probability || Number(!["waiting","blocked"].includes(a.status))-Number(!["waiting","blocked"].includes(b.status)) || (a.clubDeadline??"9999").localeCompare(b.clubDeadline??"9999") || a.id.localeCompare(b.id)).slice(0,3)
}
