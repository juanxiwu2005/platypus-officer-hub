// ob-6 (S6, 2026-11-23): three founder screens. Screen 1 holds the club name and the first event (its Skip for now skips the event only; the
// name is still required), Team finishes setup (Confirm is gone) and opens the constitution reading inline, and Goals is gone. The member
// preview has four screens: Invitation now asks for the name and email (You is gone) and About you is gone. Old addresses redirect (src/App.tsx).
export const FOUNDER_STEPS = [
    { id: "founder.name", path: "founder/name", label: "Name and first event", optional: true },
    { id: "founder.team", path: "founder/team", label: "Team", optional: false },
    { id: "founder.invite", path: "founder/invite", label: "Invite", optional: false },
];
export const MEMBER_STEPS = [
    { id: "member.invitation", path: "member/invitation", label: "Invitation", optional: false },
    { id: "member.reminders", path: "member/reminders", label: "Reminders", optional: false },
    { id: "member.busy-weeks", path: "member/busy-weeks", label: "Busy weeks", optional: true },
    { id: "member.done", path: "member/done", label: "Done", optional: false },
];
export const FLOWS = { founder: FOUNDER_STEPS, member: MEMBER_STEPS };
/** Which flow and step a /welcome sub-path belongs to, or null (welcome page, entry bridges or an old address that redirects). */
export function stepAt(pathname) {
    const sub = pathname.replace(/^\/welcome\/?/, "");
    for (const flow of ["founder", "member"]) {
        const index = FLOWS[flow].findIndex(s => s.path === sub);
        if (index >= 0)
            return { flow, index };
    }
    return null;
}
