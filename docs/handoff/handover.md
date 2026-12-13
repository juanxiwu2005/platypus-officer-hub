# Handover thread: hand-off notes

Branch: `claude/held-handover` (based on `fed897f`, NOT rebased onto the Codex commits on `fix/batch1-pre-study-fixes`).
Status: done locally, not on Preview 24. An integrator merges it.

## What Juanxi asked for (2026-12-12)

1. Undo after naming a next officer.
2. A popup "Send email invitation to {name}?" (Send / Cancel); Platypus sends the email itself.
3. The invite link for a named person must open the handover flow, not New Member Onboarding.
4. Permissions:
   - anyone may manage the handover of their own role and of roles under it (their team, their reports, any depth);
   - the President may manage every handover, including the President's own;
   - nobody but the President may manage the President's handover.
5. While testing, mail goes only to his 4 addresses (the existing allowlist); production drops the allowlist.

## What changed

- `src/lib/handoverSteps.ts`: `mayManageHandover(s, roleId)` implements rule 4 (reportsTo chain plus `org.workflowTeams[].leadRoleId`). `handoverLeadId` returns the president for every role (no VP stand-in). `mayNameSuccessor` uses `mayManageHandover`.
- `src/data/handoff.ts`: startRole / invite / clearIncoming use the manager rule; complete / meetPlan / meetDone stay with the president. `clearIncoming` refuses once the named person has joined and finished setup. Handover never edits an existing person's email. Exports `invitableEmail`.
- `src/pages/handover/RolePage.tsx`: Undo button (`handover-undo`) replaces "Change next officer" (confirm dialog if an invite was sent; hidden after the new person joined). InvitePanel: popup and "Send invitation email"; Gmail draft is the fallback.
- Invite endpoint `POST /api/club/handover-invite`: `src/server/handoverInvite.ts`, `netlify/lib/handoverInviteMail.mts`, client `src/server/client/handoverInvite.ts`, wired in handler.ts, club.mts, contract.ts, sync.ts, session.ts, Workspace.tsx, memberView.ts. It uses the SAME switch as assignment email (`PLATYPUS_ASSIGNMENT_EMAIL` + `PLATYPUS_MAIL_ALLOWLIST`), test clubs held as usual. No new env var.
- Join: `src/server/core.ts` `namedSuccessorRole` + `joinableSeat`; handler.ts join accepts the named successor only when the account email matches a real email on file, else `wrong_account` (403, new ClubErrorReason).
- Landing: `src/lib/handoverLanding.ts` `afterJoinPath`; `src/onboarding/member/Done.tsx` navigates to `/handoff/<roleId>` for a named successor (two-line change in an onboarding file).
- Docs: DECISIONS.md §16, settings-redesign/PROGRESS.md, docs/PROGRESS.md.

## Live database (hosted Supabase wfdmptwilszjuzcvtkvu)

- Migration `20261212020000_join_named_successor.sql` is APPLIED (recorded as `join_named_successor`, version 20261212185401), with Juanxi's yes ("备份后改").
- Old `join_club` definition backed up in `backup_20261212.join_club_before_named_successor`.
- As of 2026-12-13, Codex's `20261212030000_targeted_handover_invites.sql` is NOT applied.

## Tests

- New: `src/server/handoverInvite.test.ts` (8), `src/test/handoverLanding.test.ts` (4), 2 join tests in `src/server/handler.test.ts`.
- Updated: handoffStage2/3, learnStepsMeet, handoverReducer, handoverSteps, handoverReviewFixes, handoverPages, handoverInvite.test.tsx, handoverChecklistReducer, handoverHomeLeadCard, memberView.test, onboardingMemberFinish, e2e h5-five-steps and handoff-stage3.
- Full vitest passed (3324) on this branch; tsc, typecheck:netlify, lint, build clean. Playwright e2e NOT run (browsers cannot download here).

## Conflicts with the Codex commits on fix/batch1-pre-study-fixes (fa48a57..991e031)

Codex built a parallel version of the same feature. Per Juanxi, keep the ChatGPT/Codex version where they overlap and port only gaps.

- Parallel pieces: Codex `netlify/lib/handoverMail.mts`, `src/server/handover.test.ts`, `prepareInvite` action, per-handover `inviteCode` and `nominationVersion` vs this branch's `handoverInviteMail.mts`, `handoverInvite.ts`, `handoverInvite.test.ts`.
- `mayManageHandover`: both sides added it with the same name. Codex version applies only in server mode (`memberSnapshot`) and uses `org.workflowRoleTeams`; this one uses `workflowTeams[].leadRoleId`. Check the team model actually in the merged code.
- `join_club`: BOTH redefine it. Live DB has this branch's version. Codex's `20261212030000` (inviteCode lookup, needs `email_confirmed_at` + email match) would replace it when applied; applying it needs Juanxi's yes, and the backup table above still holds the original.
- Files changed on both sides: docs/PROGRESS.md, netlify/functions/club.mts, src/data/handoff.ts, src/lib/handoverSteps.ts, src/onboarding/member/Done.tsx, src/pages/handover/RolePage.tsx, src/server/client/Workspace.tsx, src/server/client/sync.ts, src/server/contract.ts, src/server/core.ts, src/server/handler.test.ts, src/server/handler.ts, src/server/memberView.test.ts, src/server/memberView.ts, src/server/session.ts.
- Gaps worth porting if Codex lacks them: the President-only rule for the President's handover, Undo hidden after the successor joined, the `/handoff/<roleId>` landing after the member welcome, the popup wording.

## Not finished

- Fresh-browser walk-through on Preview 24 after it updates (Juanxi named, invite, join as the named person).
- A named person who joined but has not finished setup can still be undone (no server seat-holder check).
- e2e not run.
