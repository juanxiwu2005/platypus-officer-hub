import { isReminderMode, REMINDER_MODES, reminderModeTestId } from "../data/reminderMode";
const KEY = "platypus.v1.onboarding";
const LIMIT = 40;
const STEP_LIMIT = 200;
let memorySeen = false;
let memoryRearmed = false;
const storage = () => window.localStorage;
const empty = () => ({ attempts: [] });
export function loadOnboardingRecord() {
    try {
        const raw = storage().getItem(KEY);
        if (!raw)
            return empty();
        const parsed = JSON.parse(raw);
        if (!parsed || !Array.isArray(parsed.attempts))
            return empty();
        return { attempts: parsed.attempts.filter(a => a && typeof a.id === "string" && (a.entry === "start" || a.entry === "explore") && typeof a.flowVersion === "string" && Array.isArray(a.steps)).slice(-LIMIT) };
    }
    catch {
        return empty();
    }
}
function save(record) {
    try {
        storage().setItem(KEY, JSON.stringify({ attempts: record.attempts.slice(-LIMIT) }));
    }
    catch { /* private/blocked storage: memory fallback still works */ }
}
export function hasSeenWelcome() {
    if (memorySeen)
        return true;
    try {
        return storage().getItem(`${KEY}.seen`) === "1";
    }
    catch {
        return false;
    }
}
export function markWelcomeSeen() {
    memorySeen = true;
    memoryRearmed = false;
    try {
        storage().setItem(`${KEY}.seen`, "1");
        storage().removeItem(`${KEY}.rearmed`);
    }
    catch { /* session-only */ }
}
/** Reset demo was used since the welcome page was last seen. Reset writes the sample club straight back, so "no saved data" alone cannot tell a first visit. */
export function isRearmed() {
    if (memoryRearmed)
        return true;
    try {
        return storage().getItem(`${KEY}.rearmed`) === "1";
    }
    catch {
        return false;
    }
}
/** Reset demo deliberately re-arms the invitation without deleting participant evidence. */
export function rearm() {
    memorySeen = false;
    memoryRearmed = true;
    try {
        storage().removeItem(`${KEY}.seen`);
        storage().setItem(`${KEY}.rearmed`, "1");
    }
    catch { /* session-only */ }
}
export function startAttempt(entry, flowVersion, sessionId) {
    const record = loadOnboardingRecord();
    const replay = record.attempts.filter(a => a.entry === entry).length;
    const id = `ob-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    record.attempts.push({ id, entry, flowVersion: String(flowVersion).slice(0, 40), replay, startedAt: Date.now(), ...(sessionId ? { sessionId: String(sessionId).slice(0, 40) } : {}), steps: [] });
    save(record);
    return id;
}
export function recordStep(attemptId, step, event) {
    const record = loadOnboardingRecord();
    const attempt = record.attempts.find(a => a.id === attemptId);
    if (!attempt || !["enter", "leave", "back", "skip", "complete", "exit"].includes(event))
        return;
    attempt.steps.push({ step: String(step).slice(0, 80), event, at: Date.now() });
    if (attempt.steps.length > STEP_LIMIT)
        attempt.steps.splice(0, attempt.steps.length - STEP_LIMIT);
    save(record);
}
export function finishAttempt(attemptId, outcome) {
    const record = loadOnboardingRecord();
    const attempt = record.attempts.find(a => a.id === attemptId);
    if (!attempt)
        return;
    attempt.finishedAt = Date.now();
    attempt.outcome = outcome;
    save(record);
}
/** Start workspace or Keep current demo was pressed. Only the first press counts (a double click, or Back and a second press, keeps the first). */
export function markSetup(attemptId, choice) {
    const record = loadOnboardingRecord();
    const attempt = record.attempts.find(a => a.id === attemptId);
    if (!attempt || attempt.setupCompletedAt !== undefined || (choice !== "start-workspace" && choice !== "keep-demo"))
        return;
    attempt.setupCompletedAt = Date.now();
    attempt.setupChoice = choice;
    save(record);
}
/**
 * The screen that holds the first event: its own screen up to ob-5; in ob-6 (S6, 2026-11-23) the first screen, together with the club name.
 * From ob-7 (2026-12-02) setup has no first event (it moved to the phase 2 tour), so there is no such screen: null.
 */
export const firstEventStep = (flowVersion) => {
    const v = flowVersion ?? "ob-1";
    if (/^ob-[1-5]$/.test(v))
        return "founder.first-event";
    return v === "ob-6" ? "founder.name" : null;
};
/**
 * Whether the president planned a first event or pressed Skip for now, read from the step events only (nothing typed):
 * the last time the First event screen was left forward (before setup ended, when it did), was that a Skip? null when it never was.
 * The screen follows the attempt's own flowVersion (firstEventStep), so files with older attempts export the same answer as before.
 */
export function firstEventChoice(attempt, step = firstEventStep(attempt?.flowVersion)) {
    if (!attempt || !step)
        return null;
    const until = attempt.setupCompletedAt ?? Infinity;
    const own = attempt.steps.filter(s => s.step === step && s.at <= until);
    for (let i = own.length - 1; i >= 0; i--)
        if (own[i].event === "leave")
            return own[i - 1]?.event === "skip" ? "skipped" : "planned";
    return null;
}
export const REMINDERS_STEP = "founder.reminders";
export const REMINDERS_ROUTE = "/welcome/founder/reminders";
/**
 * The Reminders screen's answer (P3-H), from what is already recorded, nothing new: the step events say whether the screen was last left
 * forward with Skip for now ("skipped") or Continue; for Continue, the last option ticked on that screen before leaving it is read from the
 * interaction log (`ui.change` with the radio's data-testid, in the attempt's session). `stored` (org.settings.reminderMode, when this attempt
 * pressed Start workspace) is used only if the log no longer has that tick. null: the screen was never left forward (or the answer cannot be read).
 * The screen exists only in ob-4 attempts. ob-5 (S2, 2026-11-22) removed it, so an ob-5 attempt has no founder.reminders step and this is
 * always null for it, even though its club now stores the default reminderMode: that default was never the president's answer.
 * This reader stays so files with older attempts still export their answer.
 */
export function reminderModeChoice(attempt, log, stored) {
    if (!attempt)
        return null;
    const until = attempt.setupCompletedAt ?? Infinity;
    const own = attempt.steps.filter(s => s.step === REMINDERS_STEP && s.at <= until);
    let i = own.length - 1;
    while (i >= 0 && own[i].event !== "leave")
        i--;
    if (i < 0)
        return null;
    if (own[i - 1]?.event === "skip")
        return "skipped";
    const leftAt = own[i].at;
    for (let j = log.length - 1; j >= 0; j--) {
        const e = log[j];
        if (e.type !== "ui.change" || e.at > leftAt || e.at < attempt.startedAt || (attempt.sessionId && e.session !== attempt.sessionId))
            continue;
        const p = (e.payload ?? {});
        if (p.route !== REMINDERS_ROUTE || p.checked !== true)
            continue;
        const mode = REMINDER_MODES.find(m => reminderModeTestId(m) === p.testid);
        if (mode)
            return mode;
    }
    return isReminderMode(stored) ? stored : null;
}
/** The attempt's latest moment (its start, a step, or its end): what the 6-hour session clean-up compares. */
export function attemptLastAt(a) {
    return Math.max(a.startedAt, a.finishedAt ?? 0, a.setupCompletedAt ?? 0, ...a.steps.map(s => s.at));
}
/** Remove the attempts `keep` rejects (a new study session removes those from an earlier sitting). Returns how many went. */
export function pruneAttempts(keep) {
    const record = loadOnboardingRecord();
    const kept = record.attempts.filter(keep);
    if (kept.length !== record.attempts.length)
        save({ attempts: kept });
    return record.attempts.length - kept.length;
}
