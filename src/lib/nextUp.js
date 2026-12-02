import { worstIssue } from "../pages/helpers";
const RANK = { risk: 0, watch: 1, start: 2 };
/**
 * The forecast colour a step's risk may use. A close step (Headcount, Thank-you note …) can only start after the event,
 * so before the event day its forecast is left out (Juanxi 2026-11-28): such a step is at risk only for a schedule error,
 * a Stuck status or a club deadline before today.
 */
export function riskForecastColor(state, forecast, node) {
    if (node.phase === "close") {
        const event = node.eventId ? state.events.find(candidate => candidate.id === node.eventId) : undefined;
        if (event?.date && state.today < event.date)
            return undefined;
    }
    return forecast.nodes[node.id]?.color;
}
/**
 * The one "at risk" rule (S3): an unfinished step with a schedule error, a red forecast, a Stuck status, or a club
 * deadline before today. The flow's red dot, the event head's "at risk" count and "Next up" all use it.
 */
export function isAtRisk(state, sched, forecast, node) {
    if (node.status === "done")
        return false;
    const plan = sched.nodes[node.id];
    return worstIssue(plan?.issues)?.severity === "error" || riskForecastColor(state, forecast, node) === "red"
        || node.status === "blocked" || (plan?.club ?? "9999") < state.today;
}
/**
 * The event's unfinished steps that need someone now (S3). Ranked: at risk (the flow's red dot: a schedule error,
 * a red forecast, blocked, or past its club deadline), then a yellow forecast or schedule warning, then steps whose
 * engine latest start is today or earlier. Ties go to the earlier club deadline. Every date is the rule engine's.
 */
export function nextUp(state, sched, forecast, eventId, limit = 5) {
    const rows = [];
    for (const node of state.nodes) {
        if (node.eventId !== eventId || node.status === "done")
            continue;
        const plan = sched.nodes[node.id];
        if (!plan)
            continue;
        const issue = worstIssue(plan.issues)?.severity;
        const color = riskForecastColor(state, forecast, node);
        const reason = isAtRisk(state, sched, forecast, node) ? "risk"
            : issue === "warn" || color === "yellow" ? "watch"
                : plan.latestStart <= state.today ? "start" : null;
        if (reason)
            rows.push({ node, reason, club: plan.club });
    }
    return rows
        .sort((a, b) => RANK[a.reason] - RANK[b.reason] || a.club.localeCompare(b.club) || a.node.title.localeCompare(b.node.title))
        .slice(0, limit);
}
