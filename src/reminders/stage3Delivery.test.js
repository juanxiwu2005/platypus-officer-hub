import { jsx as _jsx } from "react/jsx-runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { webcrypto } from "node:crypto";
import { seedDemo } from "../data/seed";
import { reducer, STORAGE_KEY, StoreProvider, useStore } from "../data/store";
import { applySchedule } from "../engine/schedule";
import { confirmReminderDelivery, createReminderRuntime, planReminders } from "./engine";
import { buildReminderInput } from "./facts";
import { isReminderRuntime } from "./runtime";
const NODE = "t-room";
function fixture(mode = "review_then_auto", count = 1) {
    const s = seedDemo(undefined, "v2"), source = s.nodes.find(n => n.id === NODE);
    const scheduled = applySchedule({ ...s, org: { ...s.org, settings: { ...s.org.settings, reminderMode: mode } },
        nodes: Array.from({ length: count }, (_, i) => ({ ...source, id: i ? `${NODE}-${i}` : NODE, ownerId: "jordan", ownerVersion: 0, status: "accepted", dependsOn: [], eventId: null, anchor: { kind: "fixed", official: null, club: "2026-11-05" }, waitingOn: null, waitingOnPersonId: null, clubDeadlineOverride: null })),
        events: [], funding: [], nudges: [], protocolLog: [], notifications: [], silenceCases: [], extensionRequests: [],
    });
    return { ...scheduled, today: scheduled.nodes[0].latestStart };
}
const active = (mode, count) => reducer(fixture(mode, count), { type: "upgradeReminderPlan" });
const ids = (s) => planReminders(buildReminderInput(s, s.reminderRuntime)).ready.map(c => c.id);
let store;
function Probe() { store = useStore(); return null; }
const show = (s) => render(_jsx(MemoryRouter, { children: _jsx(StoreProvider, { initial: s, children: _jsx(Probe, {}) }) }));
beforeEach(() => { localStorage.clear(); vi.stubGlobal("crypto", webcrypto); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); });
describe("stage three complete-mail delivery", () => {
    it.each(["auto_email", "review_then_auto", "review_then_self"])("validates email for platform sending in %s even when the recipient prefers another channel", mode => {
        const s = active(mode);
        const missingEmail = { ...s, people: s.people.map(p => p.id === "jordan" ? { ...p, email: "", channels: ["whatsapp"] } : p) };
        const plan = planReminders(buildReminderInput(missingEmail, missingEmail.reminderRuntime));
        expect(plan.ready.length).toBe(mode === "review_then_self" ? 1 : 0);
        expect(plan.blocked.some(b => b.reason === "unavailable_recipient")).toBe(mode !== "review_then_self");
        expect(missingEmail.reminderRuntime.deliveries).toEqual([]);
    });
    it("upgrades existing history without changing settings or inventing messages", () => {
        const s = fixture(), empty = { ...s, reminderRuntime: createReminderRuntime(s.today) };
        const old = confirmReminderDelivery(buildReminderInput(empty, empty.reminderRuntime), ids(empty)[0], "platypus");
        const v1 = { ...s, reminderRuntime: old };
        const upgraded = reducer(v1, { type: "upgradeReminderPlan" });
        expect(upgraded.org.settings).toEqual(s.org.settings);
        expect(old.deliveries).toHaveLength(1);
        expect(old.deliveries[0].message).toBeUndefined();
        expect(upgraded.reminderRuntime).toEqual({ ...old, version: 2, mailRequiredAfter: old.sequence });
        expect(isReminderRuntime(upgraded.reminderRuntime)).toBe(true);
        expect(reducer(upgraded, { type: "upgradeReminderPlan" })).toBe(upgraded);
        expect(reducer({ ...v1, viewerId: "jordan" }, { type: "upgradeReminderPlan" })).toMatchObject({ reminderRuntime: old });
        for (const invalid of [null, false, 0, { version: 99 }, { version: 2, deliveries: [] }]) {
            const bad = { ...s, reminderRuntime: invalid };
            expect(reducer(bad, { type: "upgradeReminderPlan" })).toEqual(bad);
        }
    });
    it("v2 rejects old no-body confirmation and missing snapshots corrupt only new-format records", () => {
        const s = active(), candidateId = ids(s)[0];
        expect(reducer(s, { type: "confirmPlannedReminder", candidateId, via: "platypus" })).toBe(s);
        expect(reducer(s, { type: "confirmNudgeSent", nodeId: NODE, channel: "email", text: "Old path", via: "platypus" })).toBe(s);
    });
    it("a lead explicitly reviews legacy ambiguity for future mail, keeping old history and settings", () => {
        const raw = fixture(), nudge = { id: "old", nodeId: NODE, sentOn: raw.today, sentBy: "alex", channel: "email", text: "Earlier content", response: null };
        const s = reducer({ ...raw, nudges: [nudge] }, { type: "upgradeReminderPlan" });
        expect(ids(s)).toEqual([]);
        expect(reducer({ ...s, viewerId: "jordan" }, { type: "reviewLegacyReminder", nodeId: NODE })).toMatchObject({ reminderRuntime: s.reminderRuntime });
        const next = reducer(s, { type: "reviewLegacyReminder", nodeId: NODE });
        expect(ids(next)).toHaveLength(1);
        expect(next.nudges).toEqual([nudge]);
        expect(next.org.settings).toEqual(s.org.settings);
        expect(next.reminderRuntime.updates.at(-1)).toMatchObject({ actorId: "alex", ownerReply: false });
    });
    it("automatic mode prepares through the real Provider, persists once, and attributes system activity", async () => {
        const fetch = vi.fn();
        vi.stubGlobal("fetch", fetch);
        show({ ...active("auto_email"), viewerId: "jordan" });
        await waitFor(() => expect(store.state.reminderRuntime.deliveries).toHaveLength(1));
        const delivery = store.state.reminderRuntime.deliveries[0];
        expect(delivery).toMatchObject({ via: "automatic", outcome: "simulated", recipientId: "jordan" });
        expect(delivery.message?.checked).toBe(true);
        expect(JSON.parse(localStorage.getItem(STORAGE_KEY)).reminderRuntime.deliveries).toEqual([delivery]);
        // Automatic mode records one person digest per recipient (2026-11-19), so the log shows the digest action.
        expect(delivery.digestId).toBe(store.state.reminderRuntime.digests[0].id);
        expect(store.getLog().find(l => l.type === "recordReminderDigests")?.actor).toBe("system:reminders");
        expect(JSON.stringify(store.getLog())).not.toContain(store.state.demoLinkKey);
        expect(fetch).not.toHaveBeenCalled();
    });
    it("automatic Waiting on addresses the selected helper without impersonating a leader or changing ownership", async () => {
        const s = active("auto_email");
        const waiting = reducer({ ...s, viewerId: "jordan" }, { type: "replyTask", nodeId: NODE, reply: "waiting", input: { waitingOn: "Please confirm the accessible room requirements", waitingOnPersonId: "sam" } });
        expect(waiting.reminderRuntime.deliveries).toEqual([]);
        show(waiting);
        await waitFor(() => expect(store.state.reminderRuntime.deliveries).toHaveLength(1));
        const delivery = store.state.reminderRuntime.deliveries[0];
        expect(delivery).toMatchObject({ recipientId: "sam", ownerId: "jordan", reason: "waiting_on" });
        expect(store.state.taskAccessGrants[0]).toMatchObject({ recipientId: "sam", scope: "waiting" });
        expect(store.state.nodes[0]).toMatchObject({ status: "waiting", ownerId: "jordan" });
        expect(store.state.viewerId).toBe("jordan");
    });
    it("failed automatic persistence stops, leaves no grant or success, and explicit retry saves once", async () => {
        const original = Storage.prototype.setItem, writes = vi.fn();
        const failure = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (key, value) {
            if (key === STORAGE_KEY) {
                writes();
                throw new Error("Full storage");
            }
            original.call(this, key, value);
        });
        show(active("auto_email"));
        await waitFor(() => expect(store.automaticReminders.error).toBeTruthy());
        expect(store.state.reminderRuntime.deliveries).toEqual([]);
        expect(store.state.taskAccessGrants ?? []).toEqual([]);
        expect(writes.mock.calls.length).toBeLessThanOrEqual(3);
        failure.mockRestore();
        act(() => store.automaticReminders.retry());
        await waitFor(() => expect(store.state.reminderRuntime.deliveries).toHaveLength(1));
        expect(store.automaticReminders.error).toBeNull();
        expect(JSON.parse(localStorage.getItem(STORAGE_KEY)).reminderRuntime.deliveries).toHaveLength(1);
    });
    it.each([false, true])("browser saving can recover explicitly without overriding a newer tab (newer tab: %s)", async (changed) => {
        const original = Storage.prototype.setItem;
        const failure = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (key, value) {
            if (key === STORAGE_KEY)
                throw new Error("Storage full");
            original.call(this, key, value);
        });
        show(active());
        await screen.findByRole("button", { name: "Retry browser saving" });
        const before = store.getState();
        failure.mockRestore();
        const external = JSON.stringify({ ...before, today: "2026-12-01" });
        if (changed)
            localStorage.setItem(STORAGE_KEY, external);
        fireEvent.click(screen.getByRole("button", { name: "Retry browser saving" }));
        if (changed) {
            await screen.findByText(/This organization changed in another tab/);
            expect(localStorage.getItem(STORAGE_KEY)).toBe(external);
            expect(screen.queryByRole("button", { name: "Retry browser saving" })).toBeNull();
        }
        else {
            await waitFor(() => expect(store.persistenceFailed).toBe(false));
            expect(JSON.parse(localStorage.getItem(STORAGE_KEY))).toEqual(before);
        }
        expect(store.getState()).toBe(before);
    });
});
