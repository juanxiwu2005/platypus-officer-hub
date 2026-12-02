import { DEFAULT_PERSONAL_BUFFER, computeSchedule, forecastClock, personalBuffer, topoOrder } from "./schedule";
export const FORECAST_RUNS = 1000;
export const EFFORT = { light: [1, 2], medium: [3, 5], heavy: [5, 10] };
export const FORECAST_ASSUMPTIONS = [
    "Light tasks take 1–2 working days, medium 3–5, heavy 5–10.",
    "Open work starts after the steps it waits for. Busy weeks, finals and breaks are skipped.",
    "Pending ASU approvals get the ASU lead time plus 2–4 working days.",
    "A first USG funding request needs at least 6–8 weeks. From planning experience, not official data.",
    "Extra days never count toward contributions. Percentages are estimates, not a guarantee. Steps with no owner count as unresolved.",
];
export const forecastColor = (p) => p >= .8 ? "green" : p >= .5 ? "yellow" : "red";
function random(seed) {
    let x = seed >>> 0;
    return () => { x += 0x6D2B79F5; let t = x; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
/** Pure, stable ordering and seed; never mutates state, dates, contributions or profiles. */
export function computeForecast(state, seed = 20261022) {
    const schedule = computeSchedule(state);
    const { order, looped } = topoOrder([...state.nodes].sort((a, b) => a.id.localeCompare(b.id)));
    const invalid = new Set([...looped.map(n => n.id), ...state.nodes.filter(n => n.dependsOn.includes(n.id)).map(n => n.id)]);
    const byId = new Map(state.nodes.map(n => [n.id, n]));
    const hit = Object.fromEntries(order.map(n => [n.id, 0]));
    const rng = random(seed);
    const draw = (lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));
    const clock = forecastClock(state);
    const max = (...values) => values.sort().at(-1);
    for (let run = 0; run < FORECAST_RUNS; run++) {
        const finish = {}, available = {};
        for (const n of order) {
            const plan = schedule.nodes[n.id];
            if (!plan)
                continue;
            if (n.status === "done") {
                finish[n.id] = n.completedOn ?? n.lastUpdate ?? state.today;
                available[n.id] = finish[n.id];
                hit[n.id] += finish[n.id] <= plan.club ? 1 : 0;
                continue;
            }
            if (!n.ownerId || invalid.has(n.id) || n.dependsOn.some(id => !byId.has(id) || available[id] === "9999-12-31")) {
                finish[n.id] = available[n.id] = "9999-12-31";
                continue;
            }
            const person = state.people.find(p => p.id === n.ownerId);
            const event = state.events.find(e => e.id === n.eventId);
            // Calibrated steps (FB-6): their window already includes the default one-day personal buffer, and both ends of the window are
            // working days (Headcount starts and finishes on the event day), so only extra buffer counts and the start day is a working day.
            // New sequential snapshots retain timing as source metadata but use full effort/buffer scheduling instead of that window.
            const calibrated = !!n.timing && event?.workflowRun?.snapshot.teamExecution !== "sequential";
            // A calibrated close-out step cannot start before its window opens after the event, so its extra buffer has nowhere to go either.
            const buffer = calibrated ? (n.phase === "close" ? 0 : Math.max(0, personalBuffer(state, person).days - DEFAULT_PERSONAL_BUFFER)) : personalBuffer(state, person).days;
            const opens = n.phase === "close" && event ? [calibrated ? max(event.date, plan.latestStart) : event.date] : [];
            const start = max(state.today, ...opens, ...n.dependsOn.map(id => available[id] ?? "9999-12-31"));
            const [lo, hi] = EFFORT[n.tier];
            const delay = n.status === "blocked" ? 3 : n.status === "waiting" ? draw(1, 3) : 0;
            finish[n.id] = clock(n, start, draw(lo, hi) + buffer + delay - (calibrated ? 1 : 0));
            hit[n.id] += finish[n.id] <= plan.club ? 1 : 0;
            available[n.id] = finish[n.id];
            // Submission probability is measured BEFORE the approval wait. Downstream sees the wait.
            if (["usg", "usgspeaker"].includes(n.stepKey ?? "")) {
                const funding = state.funding.find(f => f.eventId === n.eventId);
                if (!funding || funding.stage === "budget_request")
                    available[n.id] = clock(n, finish[n.id], 0, draw(42, 56));
            }
            else if (n.status === "waiting" && ["foodex", "permit"].includes(n.stepKey ?? "")) {
                const lead = n.stepKey === "permit" ? 7 : 10;
                available[n.id] = clock({ ...n, ownerId: null }, finish[n.id], lead + draw(2, 4));
            }
        }
    }
    const nodes = {};
    for (const n of order) {
        const probability = hit[n.id] / FORECAST_RUNS;
        const reasons = [];
        if (!n.ownerId)
            reasons.push("No officer has taken ownership yet.");
        if (invalid.has(n.id))
            reasons.push("A dependency loop needs to be resolved.");
        if (n.dependsOn.some(id => !byId.has(id)))
            reasons.push("A dependency is missing.");
        if (schedule.nodes[n.id]?.club < state.today && n.status !== "done")
            reasons.push("The club deadline has already passed.");
        const pending = n.dependsOn.map(id => byId.get(id)).filter((x) => !!x && x.status !== "done");
        if (pending.length)
            reasons.push(`Waiting for upstream: ${pending[0].title}.`);
        if (n.status === "waiting")
            reasons.push(`Waiting on ${n.waitingOn || "an external reply"}.`);
        if (n.status === "blocked")
            reasons.push("The owner has asked for help.");
        if (probability < .8)
            reasons.push("The remaining work and dependencies leave little time before the club deadline.");
        if (!reasons.length)
            reasons.push("The remaining steps fit within the current planning window.");
        nodes[n.id] = { nodeId: n.id, probability, color: forecastColor(probability), reasons: reasons.slice(0, 2), runs: FORECAST_RUNS };
    }
    const events = {};
    for (const e of state.events) {
        const critical = state.nodes.filter(n => n.eventId === e.id && n.phase !== "close" && n.status !== "done").map(n => nodes[n.id]).filter(Boolean).sort((a, b) => a.probability - b.probability || a.nodeId.localeCompare(b.nodeId));
        events[e.id] = critical[0] ?? { nodeId: "", probability: 1, color: "green", reasons: ["All pre-event steps are complete."], runs: FORECAST_RUNS };
    }
    return { nodes, events };
}
/**
 * The app's single forecast source: one computeForecast per state object, shared by pages, the AI
 * snapshot and the assistant. The store never mutates a state in place (every change makes a new
 * object), so the object itself is a safe cache key, and old states are garbage-collected.
 */
const cache = new WeakMap();
export function forecastFor(state) {
    let f = cache.get(state);
    if (!f) {
        f = computeForecast(state);
        cache.set(state, f);
    }
    return f;
}
export function forecastQueue(state, forecast) {
    return state.nodes.filter(n => n.status !== "done" && forecast.nodes[n.id]?.probability < .8)
        .sort((a, b) => forecast.nodes[a.id].probability - forecast.nodes[b.id].probability || Number(!["waiting", "blocked"].includes(a.status)) - Number(!["waiting", "blocked"].includes(b.status)) || (a.clubDeadline ?? "9999").localeCompare(b.clubDeadline ?? "9999") || a.id.localeCompare(b.id)).slice(0, 3);
}
