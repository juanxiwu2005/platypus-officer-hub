import { words } from "./handoffQuestions";
export const MAX_FIRST_QUESTIONS = 40;
/** The log entry where this role's next officer was named (or, failing that, where the role was handed over): their questions count from there. */
function startOf(log, roleId) {
    const about = (kinds) => log.map((e, i) => ({ e, i })).filter(({ e }) => {
        const a = e.type === "handoffAction" && e.applied ? e.payload?.action : undefined;
        return !!a && a.roleId === roleId && typeof a.kind === "string" && kinds.includes(a.kind);
    }).map(({ i }) => i);
    const named = about(["setIncoming"]), done = about(["complete"]);
    return named.length ? named[named.length - 1] : done.length ? done[done.length - 1] : -1;
}
/** The questions asked by `record.incomingId` since then, each marked as covered by the handbook (it shares a meaningful word with it) or not. */
export function firstQuestions(log, record) {
    if (!record.incomingId)
        return [];
    const start = startOf(log, record.roleId);
    if (start < 0)
        return [];
    const book = new Set(record.entries.flatMap(e => words(e.text)));
    return log.slice(start + 1)
        .filter(e => e.type === "ui.ask" && e.actor === record.incomingId && typeof e.payload?.question === "string")
        .slice(-MAX_FIRST_QUESTIONS)
        .map(e => { const text = (e.payload.question).trim(); const w = words(text); return { at: e.at, text, covered: w.length === 0 || w.some(x => book.has(x)) }; })
        .filter(q => q.text);
}
