/** A failed request, with the HTTP status so callers can tell "try again" from "sign in again". */
export class ApiError extends Error {
    constructor(message, status) { super(message); this.status = status; }
}
/**
 * How long the browser waits for an AI endpoint when it does not know the server's budget yet: 30 s. The server gives
 * up after its budget (syncAiBudgetMs() in netlify/lib/ai.mts, 26 s by default), so waiting longer only makes a person
 * wait for nothing. Use aiWaitMs() where possible: it follows the budget the server reports.
 */
export const AI_WAIT_MS = 30000;
/** The browser waits this much longer than the server's budget: room for the network and a cold start. */
export const AI_WAIT_MARGIN_MS = 4000;
let serverBudgetMs = null;
let budgetRead = null;
/** Keep the budget /api/health reported, if it is a sane number (the server keeps it within 10–55 s). */
function rememberBudget(v) {
    if (typeof v === "number" && Number.isFinite(v) && v >= 10000 && v <= 55000)
        serverBudgetMs = Math.round(v);
}
/** The server's synchronous AI budget in ms, once /api/health has reported it; null until then. */
export const aiBudgetMs = () => serverBudgetMs;
/** How long the browser waits for one AI answer: the server's budget plus 4 s, or 30 s while that is unknown. */
export const aiWaitMs = () => serverBudgetMs === null ? AI_WAIT_MS : serverBudgetMs + AI_WAIT_MARGIN_MS;
/** Read the server's budget from /api/health once per page load (later calls share the first answer). */
export function readAiBudget() {
    budgetRead ?? (budgetRead = getHealth().then(() => serverBudgetMs));
    return budgetRead;
}
/** Tests only: forget what /api/health said. */
export function resetAiBudget(value = null) { serverBudgetMs = null; budgetRead = null; rememberBudget(value); }
export const aiMiss = (e) => (e instanceof ApiError && (e.status === 504 || e.status === 408)) || (typeof e === "object" && e !== null && e.name === "AbortError") ? "timeout" : "unavailable";
/** Thrown when the person pressed Stop (the caller's AbortSignal), as opposed to the request running out of time. */
export class StoppedError extends Error {
    constructor() {
        super("Stopped");
        this.name = "StoppedError";
    }
}
export const wasStopped = (e) => e instanceof StoppedError;
/**
 * One request to /api. `signal` (FB-1): the person's Stop button; aborting it ends the request at once with a StoppedError,
 * which callers tell apart from a timeout (an AbortError from the time limit) with wasStopped().
 */
export async function callApi(path, body, timeoutMs = 30000, signal) {
    if (signal?.aborted)
        throw new StoppedError();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const stop = () => ctrl.abort();
    signal?.addEventListener("abort", stop);
    try {
        const res = await fetch("/api" + path, {
            method: body === undefined ? "GET" : "POST",
            headers: body === undefined ? {} : { "content-type": "application/json" },
            body: body === undefined ? undefined : JSON.stringify(body),
            signal: ctrl.signal,
        });
        const data = (await res.json().catch(() => ({})));
        if (signal?.aborted)
            throw new StoppedError();
        if (!res.ok)
            throw new ApiError(data.message || `HTTP ${res.status}`, res.status);
        return data;
    }
    catch (e) {
        if (signal?.aborted)
            throw new StoppedError();
        throw e;
    }
    finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", stop);
    }
}
export async function getHealth() {
    try {
        const h = await callApi("/health", undefined, 8000);
        rememberBudget(h.syncBudgetMs);
        return h;
    }
    catch {
        return { ok: false, configured: false, provider: null, model: null };
    }
}
