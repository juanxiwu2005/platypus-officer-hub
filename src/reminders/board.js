import { inactiveEventIds, onInactiveEvent } from "../data/eventLifecycle";
import { fmtShort } from "../lib/dates";
import { firstName } from "./centre";
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const nameOf = (state, id) => state.people.find(p => p.id === id)?.name ?? null;
const short = (state, id) => { const name = nameOf(state, id); return name ? firstName(name) : "Former member"; };
/** One key per task and situation: a task marked as seen comes back when its status or dates change. */
export const seenKeyOf = (n, kind) => [n.id, kind, n.ownerId ?? "", n.status, n.clubDeadline ?? "", n.latestStart ?? ""].join(":");
/** Owner set, not done, not waiting or stuck: past its Due date (overdue) or past its Start by date without a start (behind). */
export function lateKind(n, today) {
    if (!n.ownerId || n.status === "done" || n.status === "waiting" || n.status === "blocked")
        return null;
    if (n.clubDeadline && n.clubDeadline < today)
        return "overdue";
    if (n.latestStart && n.latestStart < today && (n.status === "accepted" || n.status === "unclaimed"))
        return "behind";
    return null;
}
/** Reasons that sit in amber (the task's own status says why) or nowhere (one email per person per day, email limits). */
const AMBER_REASONS = new Set(["unresolved_waiting", "paused"]);
const QUIET_REASONS = new Set(["already_sent_today", "daily_limit", "daily_reserved", "weekly_limit", "weekly_reserved"]);
const FIX_LABEL = {
    unavailable_recipient: "No valid email", legacy_history: "Check earlier reminders", task_limit: "Reminder limit reached",
};
export function boardItems(state, q, dc, seen) {
    const today = state.today;
    const review = q.mode !== "auto_email";
    const nodes = new Map(state.nodes.map(n => [n.id, n]));
    const mailMeta = (p) => `${plural(p.tasks.length, "task")}: ${p.tasks[0]?.title ?? ""}${p.tasks.length > 1 ? " …" : ""}`;
    const red = [], amber = [], green = [];
    if (review)
        for (const p of dc.people)
            if (p.group)
                red.push({ id: `mail:${p.recipientId}`, band: "red", kind: "mail", recipientId: p.recipientId,
                    group: q.mode === "review_then_auto" ? "Emails to approve" : "Emails to send", title: p.name, meta: mailMeta(p),
                    tag: { label: plural(p.tasks.length, "task"), tone: "plain" } });
    const taken = new Set();
    // Reminders the engine holds back for a task: no owner (red), a fix (red), waiting or stuck (amber, from the task's status below).
    for (const b of q.blocked) {
        const n = nodes.get(b.nodeId);
        if (!n || n.status === "done" || taken.has(n.id) || QUIET_REASONS.has(b.blockedReason ?? "") || AMBER_REASONS.has(b.blockedReason ?? ""))
            continue;
        taken.add(n.id);
        if (b.blockedReason === "no_owner")
            red.push({ id: `task:${n.id}`, band: "red", kind: "no_owner", nodeId: n.id, blockedReason: b.blockedReason,
                group: "No owner yet", title: n.title, meta: n.clubDeadline ? `Due ${fmtShort(n.clubDeadline)}` : "No due date", tag: { label: "No owner", tone: "late" } });
        else
            red.push({ id: `fix:${n.id}`, band: "red", kind: "fix", nodeId: n.id, blockedReason: b.blockedReason,
                group: "Needs a fix", title: n.title, meta: `${n.ownerId ? `${short(state, n.ownerId)} · ` : ""}${FIX_LABEL[b.blockedReason ?? ""] ?? "Review this task"}`,
                tag: { label: "Fix", tone: "late" } });
    }
    const late = [];
    const inactive = inactiveEventIds(state);
    for (const n of state.nodes) {
        if (taken.has(n.id) || n.status === "done" || onInactiveEvent(state, n, inactive))
            continue;
        const kind = lateKind(n, today);
        if (kind) {
            const key = seenKeyOf(n, kind), done = seen.has(key);
            late.push({ id: `task:${n.id}`, band: "red", kind, nodeId: n.id, seenKey: key, group: "Behind schedule",
                title: n.title, meta: `${short(state, n.ownerId)} · ${kind === "overdue" ? `Due ${fmtShort(n.clubDeadline)}` : `Start by ${fmtShort(n.latestStart)}`}`,
                tag: done ? { label: "Seen", tone: "good" } : { label: kind === "overdue" ? "Overdue" : "Behind", tone: "late" } });
            continue;
        }
        if (n.status !== "waiting" && n.status !== "blocked")
            continue;
        const kindA = n.status === "waiting" ? "waiting" : "stuck";
        const key = seenKeyOf(n, kindA), done = seen.has(key);
        const block = q.blocked.find(b => b.nodeId === n.id);
        const on = n.waitingOnPersonId ? short(state, n.waitingOnPersonId) : waitingPhrase(n.waitingOn);
        amber.push({ id: `task:${n.id}`, band: "amber", kind: kindA, nodeId: n.id, seenKey: key, blockedReason: block?.blockedReason,
            group: kindA === "waiting" ? "Waiting on someone" : "Stuck", title: n.title,
            meta: `${n.ownerId ? short(state, n.ownerId) : "No owner"} · ${kindA === "stuck" ? "Asked for help" : on ? `Waiting on ${on}` : "Waiting on whom?"}`,
            tag: done ? { label: "Seen", tone: "good" } : { label: kindA === "waiting" ? "Waiting" : "Stuck", tone: "warn" } });
    }
    // Overdue first, then behind schedule; each by its own date.
    const dateOf = (x) => { const n = nodes.get(x.nodeId); return (x.kind === "overdue" ? n.clubDeadline : n.latestStart) ?? ""; };
    late.sort((a, b) => Number(b.kind === "overdue") - Number(a.kind === "overdue") || dateOf(a).localeCompare(dateOf(b)) || a.id.localeCompare(b.id));
    amber.sort((a, b) => Number(a.kind === "stuck") - Number(b.kind === "stuck") || a.title.localeCompare(b.title));
    // Red reads: emails, no owner, behind schedule, then fixes.
    const order = { mail: 0, no_owner: 1, overdue: 2, behind: 2, fix: 3 };
    const redAll = [...red, ...late].sort((a, b) => order[a.kind] - order[b.kind]);
    const replied = new Set(q.replies.filter(r => r.sentOn === today).map(r => r.recipientId));
    for (const p of dc.people) {
        if (p.sent)
            green.push({ id: `sent:${p.recipientId}`, band: "green", kind: "sent", recipientId: p.recipientId, group: "Sent today",
                title: p.name, meta: `${plural(p.sent.nodeIds.length, "task")}`, tag: replied.has(p.recipientId) ? { label: "Replied", tone: "good" } : { label: "No reply yet", tone: "plain" } });
        else if (p.group && !review)
            green.push({ id: `going:${p.recipientId}`, band: "green", kind: "going", recipientId: p.recipientId, group: "Going out today",
                title: p.name, meta: mailMeta(p), tag: { label: "Automatic", tone: "plain" } });
        else if (!p.group && p.held > 0)
            green.push({ id: `held:${p.recipientId}`, band: "green", kind: "held", recipientId: p.recipientId, group: "Next email",
                title: p.name, meta: `${plural(p.held, "task")} in the next email`, tag: { label: "Next email", tone: "plain" } });
    }
    const groupOrder = ["Sent today", "Going out today", "Next email"];
    green.sort((a, b) => groupOrder.indexOf(a.group) - groupOrder.indexOf(b.group));
    return [...redAll, ...amber, ...green];
}
export const isOpenItem = (x, seen) => !x.seenKey || !seen.has(x.seenKey);
/** Free text such as "A reply from the USG office" reads mid-sentence as "a reply from the USG office"; "USG" stays. */
export const waitingPhrase = (text) => text && /^[A-Z][a-z ]/.test(text) ? text[0].toLowerCase() + text.slice(1) : text ?? "";
export function bands(state, q, dc, items, seen) {
    const of = (band) => items.filter(x => x.band === band);
    const open = (list) => list.filter(x => isOpenItem(x, seen));
    const red = of("red"), amber = of("amber"), green = of("green");
    const count = (list, ...kinds) => open(list).filter(x => kinds.includes(x.kind)).length;
    const mails = count(red, "mail"), owners = count(red, "no_owner"), late = count(red, "overdue", "behind"), fixes = count(red, "fix");
    const redSummary = [mails && plural(mails, q.mode === "review_then_auto" ? "email to approve" : "email to send", q.mode === "review_then_auto" ? "emails to approve" : "emails to send"),
        owners && `${owners} without an owner`, late && `${late} behind schedule`, fixes && plural(fixes, "to fix", "to fix")].filter(Boolean).join(" · ");
    const waiting = count(amber, "waiting"), stuck = count(amber, "stuck");
    const amberSummary = [waiting && `${waiting} waiting on someone`, stuck && `${stuck} stuck`].filter(Boolean).join(" · ");
    const sent = dc.sentToday, replied = new Set(q.replies.filter(r => r.sentOn === state.today).map(r => r.recipientId)).size;
    const onHold = q.mode !== "auto_email" && q.mode !== null && dc.groups.length > 0 && sent === 0;
    const greenSummary = q.mode === null ? "Choose how reminders go out in Settings."
        : onHold ? `They go out when you ${q.mode === "review_then_auto" ? "press Send" : "send them"}.`
            : [`${sent} sent today`, sent ? `${replied} replied` : null, dc.nextCheck ? `next check ${fmtShort(dc.nextCheck.on)}` : null].filter(Boolean).join(" · ");
    return [
        { band: "red", heading: "Needs you now", summary: redSummary || "Nothing needs you right now.", count: open(red).length, items: red },
        { band: "amber", heading: "Keep an eye on", summary: amberSummary || "Nothing is waiting or stuck.", count: open(amber).length, items: amber },
        { band: "green", heading: q.mode === null ? "Reminders are off" : onHold ? "Emails are on hold" : "Platypus is on it", summary: greenSummary, count: green.length, items: green },
    ];
}
