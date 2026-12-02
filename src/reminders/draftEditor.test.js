import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { webcrypto } from "node:crypto";
import { RailProvider } from "../components/rail/RailContext";
import { StoreProvider, reducer, useStore } from "../data/store";
import { seedDemo } from "../data/seed";
import { installEditCapture, installUiCapture } from "../lib/uiLog";
import Today from "../pages/Today";
import { BoardDetails, closeDetails, openBand, openEmail } from "../test/boardHarness";
import { clearDrafts } from "./draft";
import { planReminderDigests } from "./digest";
// R-S0 §4 on the shipped seed club (Sat Oct 31): Maya 1 task, Jordan 3, Priya 1. Real prepare and record; nothing is sent.
const LINE = "Thanks for jumping on this one.";
let latest;
let log;
let store;
function Observer() { store = useStore(); latest = store.state; log = store.getLog; return null; }
/** Rename one of this person's tasks, as an officer would in Task Details. */
const rename = (recipientId, index, title) => {
    const nodeId = planReminderDigests(latest).groups.find(g => g.recipientId === recipientId).candidates[index].nodeId;
    act(() => { expect(store.tryDispatch({ type: "updateNode", id: nodeId, patch: { title } })).toBe(true); });
};
const club = (mode) => {
    const s = seedDemo(undefined, "v2");
    return reducer({ ...s, org: { ...s.org, settings: { ...s.org.settings, reminderMode: mode } } }, { type: "upgradeReminderPlan" });
};
const show = (mode) => render(_jsx(MemoryRouter, { children: _jsx(StoreProvider, { initial: club(mode), children: _jsxs(RailProvider, { children: [_jsx(Observer, {}), _jsx(Today, {}), _jsx(BoardDetails, {})] }) }) }));
const row = (id) => within(document.querySelector(`[data-testid="rq-person"][data-recipient="${id}"]`));
/** Traffic-light board (2026-12-02): a person's email opens in the rail's Details from their tile; `name` labels the call site. */
async function openRow(id, _name) {
    await openEmail(id);
    return row(id).findByTestId("rq-draft", undefined, { timeout: 8000 });
}
const bodyOf = (id) => row(id).getByRole("textbox", { name: "Message" });
const type = (field, value) => fireEvent.input(field, { target: { value } });
beforeEach(() => { localStorage.clear(); vi.stubGlobal("crypto", webcrypto); vi.stubGlobal("fetch", vi.fn()); });
afterEach(() => { cleanup(); clearDrafts(); localStorage.clear(); vi.unstubAllGlobals(); });
describe("the editable email in a person's row", () => {
    it("review_then_auto: add a line, lose a link, put it back, undo and redo, then Send records the edited email", async () => {
        show("review_then_auto");
        const box = within(await openRow("maya", "Maya Chen"));
        expect(box.getByTestId("rq-draft-to").textContent).toBe("maya.chen@example.org");
        const body = bodyOf("maya");
        const token = body.value.match(/\[Open task: [^\]]+\]/)[0];
        expect(body.value).not.toMatch(/https?:/);
        expect(box.getByTestId("rq-draft-restore").getAttribute("aria-disabled")).toBe("true");
        type(body, body.value.replace(/^(Hi Maya,)/, `$1\n\n${LINE}`));
        expect(box.getByTestId("rq-draft-restore").getAttribute("aria-disabled")).toBe("false");
        type(body, body.value.replace(token, ""));
        const send = row("maya").getByRole("button", { name: "Send to Maya" });
        expect(box.getByTestId("rq-draft-missing").textContent).toContain("Missing link: ");
        expect(send.disabled).toBe(true);
        fireEvent.click(box.getByTestId("rq-draft-putback"));
        expect(box.queryByTestId("rq-draft-missing")).toBeNull();
        expect(send.disabled).toBe(false);
        // Undo takes back Put back (one step); the keyboard shortcuts work in the box.
        fireEvent.click(box.getByTestId("rq-draft-undo"));
        expect(bodyOf("maya").value).not.toContain(token);
        fireEvent.keyDown(bodyOf("maya"), { key: "y", ctrlKey: true });
        expect(bodyOf("maya").value).toContain(token);
        fireEvent.keyDown(bodyOf("maya"), { key: "z", metaKey: true });
        expect(bodyOf("maya").value).not.toContain(token);
        fireEvent.keyDown(bodyOf("maya"), { key: "Z", ctrlKey: true, shiftKey: true });
        expect(bodyOf("maya").value).toContain(token);
        expect(bodyOf("maya").value).toContain(LINE);
        const subject = box.getByRole("textbox", { name: "Subject" });
        type(subject, "");
        expect(box.getByTestId("rq-draft-limits").textContent).toBe("Add a subject.");
        expect(send.disabled).toBe(true);
        type(subject, "A quick note");
        fireEvent.click(send, { detail: 1 });
        await waitFor(() => expect(latest.reminderRuntime.digests).toHaveLength(1), { timeout: 8000 });
        const snap = latest.reminderRuntime.digests[0];
        expect(snap).toMatchObject({ edited: true, subject: "A quick note", recipientId: "maya", via: "platypus" });
        expect(snap.body).toContain(LINE);
        expect(snap.body).toContain(`Open task: ${snap.taskUrls[0]}`);
        expect(snap.original.body).not.toContain(LINE);
        fireEvent.click(screen.getByTestId("open-history"));
        expect((await screen.findByTestId("rq-edited")).textContent).toBe("Edited");
    });
    it("collapsing and reopening a row, or opening another row, keeps the edit", async () => {
        show("review_then_auto");
        await openRow("jordan", "Jordan Patel");
        type(bodyOf("jordan"), `${bodyOf("jordan").value}\n${LINE}`);
        closeDetails();
        await openRow("maya", "Maya Chen");
        await openRow("jordan", "Jordan Patel");
        expect(bodyOf("jordan").value.endsWith(LINE)).toBe(true);
        fireEvent.click(row("jordan").getByTestId("rq-draft-restore"));
        expect(bodyOf("jordan").value).not.toContain(LINE);
        fireEvent.click(row("jordan").getByTestId("rq-draft-undo"));
        expect(bodyOf("jordan").value.endsWith(LINE)).toBe(true);
    });
    it("review_then_self: Open in Gmail uses the draft and fills To; I sent this survives collapsing the row", async () => {
        show("review_then_self");
        await openRow("jordan", "Jordan Patel");
        type(bodyOf("jordan"), bodyOf("jordan").value.replace(/^(Hi Jordan,)/, `$1\n\n${LINE}`));
        const gmail = row("jordan").getByRole("link", { name: "Open in Gmail" });
        const url = new URL(gmail.getAttribute("href"));
        expect(url.host).toBe("mail.google.com");
        expect(url.searchParams.get("to")).toBe("jordan.patel@example.org");
        const mailed = url.searchParams.get("body");
        expect(mailed).toContain(LINE);
        expect(mailed).not.toContain("[Open task:");
        expect(mailed.match(/Open task: https?:\/\/\S+access=\S+/g)).toHaveLength(3);
        expect(row("jordan").queryByTestId("rq-person-sent-self")).toBeNull();
        fireEvent.click(gmail);
        expect(row("jordan").getByTestId("rq-person-sent-self")).toBeTruthy();
        closeDetails();
        await openRow("jordan", "Jordan Patel");
        fireEvent.click(row("jordan").getByTestId("rq-person-sent-self"), { detail: 1 });
        await waitFor(() => expect(latest.reminderRuntime.digests).toHaveLength(1), { timeout: 8000 });
        const snap = latest.reminderRuntime.digests[0];
        expect(snap).toMatchObject({ edited: true, via: "manual", recipientId: "jordan" });
        expect(`${snap.subject}\n\n${snap.body}`).toBe(snap.text);
        expect(snap.body).toBe(mailed);
    });
    it("review_then_self: a missing link turns Open in Gmail off and says why", async () => {
        show("review_then_self");
        await openRow("maya", "Maya Chen");
        type(bodyOf("maya"), bodyOf("maya").value.replace(/\[Open task: [^\]]+\]/, ""));
        expect(row("maya").queryByRole("link", { name: "Open in Gmail" })).toBeNull();
        expect(row("maya").getByRole("button", { name: "Open in Gmail" }).getAttribute("aria-disabled")).toBe("true");
        expect(row("maya").getByTestId("rq-draft-missing").textContent).toMatch(/^Missing link: .+Put back links$/);
    });
    it("Send all sends each current draft, and stops with a named reason when one has a missing link", async () => {
        show("review_then_auto");
        await openRow("jordan", "Jordan Patel");
        type(bodyOf("jordan"), bodyOf("jordan").value.replace(/\[Open task: [^\]]+\]/, ""));
        closeDetails();
        expect(screen.getByTestId("rq-feedback").textContent).toBe("Put back the task link in Jordan's email first.");
        fireEvent.click(screen.getByTestId("send-all-digests"));
        await screen.findByText("Put back the task link in Jordan's email first.", undefined, { timeout: 8000 });
        expect(latest.reminderRuntime.digests ?? []).toEqual([]);
        await openRow("jordan", "Jordan Patel");
        fireEvent.click(row("jordan").getByTestId("rq-draft-putback"));
        type(bodyOf("jordan"), `${bodyOf("jordan").value}\n${LINE}`);
        fireEvent.click(screen.getByTestId("send-all-digests"));
        await waitFor(() => expect(latest.reminderRuntime.digests).toHaveLength(3), { timeout: 8000 });
        const snaps = latest.reminderRuntime.digests;
        expect(snaps.map(d => [d.recipientId, d.edited ?? false])).toEqual([["maya", false], ["jordan", true], ["priya", false]]);
        expect(snaps[1].body.endsWith(LINE)).toBe(true);
    });
    it("Send all is disabled while a draft cannot go out, and the summary's status line says why", async () => {
        show("review_then_auto");
        const sendAll = screen.getByTestId("send-all-digests");
        expect(sendAll.disabled).toBe(false);
        await openRow("maya", "Maya Chen");
        type(bodyOf("maya"), bodyOf("maya").value.replace(/\[Open task: [^\]]+\]/, ""));
        expect(sendAll.disabled).toBe(true);
        expect(screen.getByTestId("rq-feedback").textContent).toBe("Put back the task link in Maya's email first.");
        expect(sendAll.getAttribute("aria-describedby")).toBe(screen.getByTestId("rq-feedback").id);
        fireEvent.click(row("maya").getByTestId("rq-draft-putback"));
        expect(sendAll.disabled).toBe(false);
        expect(screen.getByTestId("rq-feedback").textContent).toBe("");
    });
    it("a task renamed after the edit, with the row closed: Send all stops, named, and the row shows the change when it opens", async () => {
        show("review_then_auto");
        await openRow("jordan", "Jordan Patel");
        type(bodyOf("jordan"), `${bodyOf("jordan").value}\n${LINE}`);
        closeDetails();
        rename("jordan", 0, "Book the large spring meeting room");
        fireEvent.click(screen.getByTestId("send-all-digests"));
        await waitFor(() => expect(screen.getByTestId("rq-feedback").textContent).toBe("Jordan's email changed. Open it and review before sending."), { timeout: 8000 });
        expect(latest.reminderRuntime.digests ?? []).toEqual([]);
        expect(screen.getByTestId("send-all-digests").disabled).toBe(true);
        await openRow("jordan", "Jordan Patel");
        expect(row("jordan").getByTestId("rq-draft-changed").textContent).toContain("This email's tasks changed.");
        expect(bodyOf("jordan").value).toContain("[Open task: Book the large spring meeting room]");
        expect(bodyOf("jordan").value.endsWith(LINE)).toBe(true);
        // Seen: Send all is back, and the edit goes out with the current task links.
        await waitFor(() => expect(screen.getByTestId("send-all-digests").disabled).toBe(false));
        fireEvent.click(screen.getByTestId("send-all-digests"));
        await waitFor(() => expect(latest.reminderRuntime.digests).toHaveLength(3), { timeout: 8000 });
        const jordan = latest.reminderRuntime.digests.find(d => d.recipientId === "jordan");
        expect(jordan.edited).toBe(true);
        expect(jordan.body.endsWith(LINE)).toBe(true);
        for (const link of jordan.taskUrls)
            expect(jordan.body).toContain(`Open task: ${link}`);
    });
    it("a task renamed after the edit, with the email closed: reopening shows the change, then its Send records the edit", async () => {
        show("review_then_auto");
        await openRow("maya", "Maya Chen");
        type(bodyOf("maya"), `${bodyOf("maya").value}\n${LINE}`);
        closeDetails();
        rename("maya", 0, "Reconcile the October receipts");
        await openRow("maya", "Maya Chen");
        expect(row("maya").getByTestId("rq-draft-changed")).toBeTruthy();
        expect(latest.reminderRuntime.digests ?? []).toEqual([]);
        await waitFor(() => expect(row("maya").getByRole("button", { name: "Send to Maya" }).disabled).toBe(false));
        fireEvent.click(row("maya").getByRole("button", { name: "Send to Maya" }), { detail: 1 });
        await waitFor(() => expect(latest.reminderRuntime.digests).toHaveLength(1), { timeout: 8000 });
        expect(latest.reminderRuntime.digests[0]).toMatchObject({ edited: true, recipientId: "maya" });
    });
    it("review_then_self: typing after Open in Gmail hides I sent this until Gmail gets the new text", async () => {
        show("review_then_self");
        await openRow("maya", "Maya Chen");
        fireEvent.click(row("maya").getByRole("link", { name: "Open in Gmail" }));
        expect(row("maya").getByTestId("rq-person-sent-self")).toBeTruthy();
        type(bodyOf("maya"), `${bodyOf("maya").value}\n${LINE}`);
        expect(row("maya").queryByTestId("rq-person-sent-self")).toBeNull();
        fireEvent.click(row("maya").getByTestId("rq-draft-undo"));
        expect(row("maya").queryByTestId("rq-person-sent-self")).toBeNull();
        const gmail = row("maya").getByRole("link", { name: "Open in Gmail" });
        const mailed = new URL(gmail.getAttribute("href")).searchParams.get("body");
        fireEvent.click(gmail);
        fireEvent.click(row("maya").getByTestId("rq-person-sent-self"), { detail: 1 });
        await waitFor(() => expect(latest.reminderRuntime.digests).toHaveLength(1), { timeout: 8000 });
        expect(latest.reminderRuntime.digests[0].body).toBe(mailed);
    });
    it("Reset demo, an imported file and View as clear every draft", async () => {
        show("review_then_auto");
        const editMaya = async () => {
            await openRow("maya", "Maya Chen");
            type(bodyOf("maya"), `${bodyOf("maya").value}\n${LINE}`);
            closeDetails();
        };
        const reopened = async () => {
            await openRow("maya", "Maya Chen");
            const body = bodyOf("maya").value;
            closeDetails();
            return body;
        };
        await editMaya();
        expect(await reopened()).toContain(LINE);
        const saved = latest;
        act(() => store.reset());
        expect(await reopened()).not.toContain(LINE);
        await editMaya();
        act(() => store.dispatch({ type: "replace", state: saved }));
        expect(await reopened()).not.toContain(LINE);
        await editMaya();
        const viewer = latest.viewerId, other = latest.people.find(p => p.id !== viewer).id;
        act(() => { store.dispatch({ type: "setViewer", viewerId: other }); store.dispatch({ type: "setViewer", viewerId: viewer }); });
        expect(await reopened()).not.toContain(LINE);
    });
    it("auto_email keeps the read-only preview", async () => {
        show("auto_email");
        await waitFor(() => expect(latest.reminderRuntime.digests?.length ?? 0).toBeGreaterThan(0), { timeout: 8000 });
        openBand("green");
        fireEvent.click(document.querySelector('[data-testid="band-green"] [data-testid="rq-tile"]'));
        const person = await waitFor(() => document.querySelector('[data-testid="board-detail"] [data-testid="rq-person"]'));
        await within(person).findByTestId("digest-mail", undefined, { timeout: 8000 });
        expect(within(person).queryByTestId("rq-draft")).toBeNull();
    });
});
describe("research logging", () => {
    it("typed subject and body never reach the interaction log; buttons log fixed names", async () => {
        const events = [];
        const stopClicks = installUiCapture(document, e => events.push(e), { trustedOnly: false });
        const stopEdits = installEditCapture(document, e => events.push(e), { trustedOnly: false });
        try {
            show("review_then_self");
            await openRow("maya", "Maya Chen");
            const secret = "SECRET-TYPED-LINE-73";
            const subject = row("maya").getByRole("textbox", { name: "Subject" });
            act(() => subject.focus());
            type(subject, `Hello ${secret}`);
            const body = bodyOf("maya");
            act(() => body.focus());
            type(body, `${body.value}\n${secret} body`);
            type(body, body.value.replace(/\[Open task: [^\]]+\]/, ""));
            for (const id of ["rq-draft-putback", "rq-draft-undo", "rq-draft-redo", "rq-draft-restore", "rq-draft-undo"])
                fireEvent.click(row("maya").getByTestId(id));
            fireEvent.click(row("maya").getByRole("link", { name: "Open in Gmail" }));
            fireEvent.click(row("maya").getByTestId("rq-person-sent-self"), { detail: 1 });
            await waitFor(() => expect(latest.reminderRuntime.digests).toHaveLength(1), { timeout: 8000 });
            expect(latest.reminderRuntime.digests[0].body).toContain(secret);
            const written = JSON.stringify([events, log()]);
            expect(written).not.toContain(secret);
            expect(written).not.toContain("[Open task:");
            expect(events.filter(e => e.type === "ui.edit").map(e => e.payload.field)).toEqual(expect.arrayContaining(["Subject", "Message"]));
            expect(events.filter(e => e.type === "ui.click").map(e => e.payload.testid)).toEqual(expect.arrayContaining(["rq-draft-putback", "rq-draft-undo", "rq-draft-redo", "rq-draft-restore", "rq-person-gmail"]));
            const gmail = events.find(e => e.payload.testid === "rq-person-gmail");
            expect(gmail.payload.href).toBe("mail.google.com/mail/");
        }
        finally {
            stopClicks();
            stopEdits();
        }
    });
});
