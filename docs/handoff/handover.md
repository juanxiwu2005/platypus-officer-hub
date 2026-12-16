# Handover thread: hand-off notes

Integration branch: `integ/handover` (base `991e0314`, which holds Codex's handover rebuild). The original Claude work is the
held branch `held-handover` (commits 0d0a2c6, 4b21852, e94f385, d3b48ac, based on `fed897f`). Per Juanxi, where both built the same
feature Codex's version is the base and only the pieces it lacked were ported. Not pushed; the integrator merges it.

## What Juanxi asked for (2026-12-12)

1. Undo after naming a next officer.
2. A popup "Send email invitation to {name}?" (Send / Cancel); Platypus sends the email itself.
3. The named person's link opens the handover flow, not the plain new-member path.
4. Permissions: anyone manages the handover of their own role and the roles under it (reports at any depth, a team they lead);
   the President manages every handover, including their own; nobody but the President manages the President's.
5. While testing, mail goes only to the allowlist; production drops the allowlist.

The record is `docs/settings-redesign/DECISIONS.md` §16.

## Kept from Codex (not replaced)

- `netlify/lib/handoverMail.mts` (outbox-backed send), `src/server/handover.test.ts`, the `prepareInvite` action, the per-handover
  `inviteCode` (targeted link `#/join?invite=<handover code>&person=<id>`), `nominationVersion` and the stale-Undo guard, the
  `HostedInvitePanel`, the `handover_invite` endpoint, the targeted seat lookup in the join and seats handlers, and the server-mode
  landing in `AccountDone`.

## Dropped from the held branch (Codex covers it)

- `src/server/handoverInvite.ts`, `netlify/lib/handoverInviteMail.mts`, `src/server/client/handoverInvite.ts` and their tests,
  the `wrong_account` join reason, `namedSuccessorRole` / `joinableSeat` in core.ts, the held join tests in handler.test.ts and
  memberView.test.ts, and the held demo-mode email popup (the demo keeps Codex's Gmail draft panel; Platypus sends mail only in
  server mode).

## Ported

- (a) `mayManageHandover` (src/lib/handoverSteps.ts), now the same in demo and server mode: president = every role; President
  role = president only; others = own role, the `reportsToId` chain at any depth, and roles on a team they lead
  (`org.workflowTeams[].leadRoleId`, membership from `org.workflowRoleTeams`) plus the roles under those. Codex's "same team" rule
  (any teammate) is narrowed to "a team they lead". `handoverLeadId` is the president for every role (no vice-president stand-in).
  The reducer (src/data/handoff.ts): managers start, name, Undo and prepare/record invitations; the president alone leaves a role
  open, plans and marks the one-on-one, confirms the handover and adds/ticks the checklist (with the next officer). The board
  (src/pages/Handoff.tsx) and the role page follow the same split; only the president's naming counts toward badges.
- (b) Undo: labelled "Undo" in the demo and hosted panels; hidden, and refused by the reducer on both sides, once the new next
  officer joined (`successorJoined`: setup finished, or `accountEmail` / `accountSetup` stored by the join). The member view gives a
  manager only `incomingJoined: true` on the record, never the account address.
- (c) `src/lib/handoverLanding.ts` `afterJoinPath`: the demo member welcome (`member/Done.tsx`) sends a named next officer to
  `/handoff/<roleId>`. Server mode already did this (Codex, `AccountDone`).
- (d) Hosted popup "Send email invitation to {name}?" with Send / Cancel. Send uses Codex's `handover_invite` endpoint
  (`handoverMail.mts`); while mail is off or a send fails, a Gmail draft with the same targeted link is offered. The handover mail
  now uses `assignmentEmailConfig()` (the assignment email switch `PLATYPUS_ASSIGNMENT_EMAIL` and `PLATYPUS_MAIL_ALLOWLIST`), not a
  separate `PLATYPUS_HANDOVER_EMAIL` switch. No new environment variable.

## Database (hosted Supabase): read before applying anything

Live state on 2026-12-13: `join_club` is the held branch's definition, recorded as version `20261212185401` name
`join_named_successor` (applied with Juanxi's yes; the old definition is in `backup_20261212.join_club_before_named_successor`).
It is now in the repo as `supabase/migrations/20261212185401_join_named_successor.sql`. Codex's targeted-invite migration is NOT
applied.

What each `join_club` accepts:

| | Live (20261212185401) | Codex (targeted invites) |
|---|---|---|
| `p_invite` | the club's `invite_code` only | the club's code, or a handover's `inviteCode` |
| Named next officer | via the club code, if an open record names them; email must equal `auth.users.email` (not checked as confirmed; empty and `@example.org` skip the check) | only via the handover's own code, with a confirmed email equal to the saved one |
| Club code + pending next officer | allowed | refused |

What the merged code does against the live function (no migration needed):

- Targeted link: `GET /seats` and `POST /join` call `handover_invite_seat`. It is missing (PGRST202), so
  `supabaseClubDb.handoverInviteSeat` reads the club whose `state->handoffRoles` contains that `inviteCode` (legacy storage, the
  same column the live `join_club` reads), applies `handover_invitee`'s conditions (open record, person `incomingFor` the role, not
  left, email on file) and refuses a seat another account holds. It returns `joinInvite` (the club's own code) and `address`.
- The join handler then requires the account's confirmed address (`verifiedEmail`) to equal that saved address, and calls the live
  `join_club` with the club's code, which accepts the named next officer. The same people can join as with Codex's function.
- Mail: `reserve_handover_invite_mail` / `finish_handover_invite_mail` are missing, so there is no outbox row (no delivery record,
  no daily cap). `handoverMail.mts` therefore sends only in Preview test mode, to an address on `PLATYPUS_MAIL_ALLOWLIST`; it
  refuses a person whose seat is taken and sends once with the provider's idempotency key (one email per address and club day).
  Without an allowlist (production) it answers `not_allowed`, and the page offers its Gmail draft / copy-link option instead.
  Platypus-sent handover email outside the allowlist starts working once `20261213015000` is applied.
- Not available until the migration: the `revoke_withdrawn_handover` trigger. The flows above do not need it, because Undo is
  refused once the successor joined, and the targeted path only admits a confirmed address (so the join always stores it).

Applying Codex's migration later: it was `20261212030000_targeted_handover_invites.sql`, which sorts BEFORE the live
`20261212185401`. Pushed as is, `supabase db push` would stop on it as out of order (with `--include-all` it would be applied
after the live one anyway, since it is the unapplied one). This branch first renamed it to `20261213000000`; at integration
(December 13) it became `supabase/migrations/20261213015000_targeted_handover_invites.sql` (body unchanged, a header explains),
so a normal push applies it after the live migration and after `20261213010000_reminder_email_delivery.sql` (Codex's
`20261212020000`, renamed at integration). Order matters: `reserve_handover_invite_mail` inserts `notification_outbox` rows of
kind `handover_invite`, which only the reminder migration's `notification_outbox_kind_check` admits; applied without it, every
Platypus handover email would fail with a check violation. Its `join_club` becomes the final definition. That is what the code
expects once `handover_invite_seat` exists; the fallback then stops being used. Recommended safe path, only with Juanxi's yes:
back up `join_club` again, apply `20261213010000` (if not already applied) and then `20261213015000`, check that
`handover_invite_seat`, `reserve_handover_invite_mail` and `revoke_withdrawn_handover` exist in `pg_proc`, then walk a targeted
join on Preview. Once applied, a pending next officer can no longer join through the club-wide code (their own link still works);
that is Codex's intended behaviour.

## Tests and checks

- New or changed: `src/server/handover.test.ts` (led-team rule, Undo after join, fallback join), `src/server/supabaseAdapter.test.ts`
  (fallback seat lookup), `src/test/handoverLanding.test.ts`, and the held test updates for the permission rule (handoverSteps,
  handoffStage2/3, handoverReducer, handoverPages, handoverReviewFixes, handoverChecklistReducer, handoverHomeLeadCard,
  learnStepsMeet, onboardingMemberFinish, handoverInvite.test.tsx).
- e2e `h5-five-steps` and `handoff-stage3` updated by reading; Playwright cannot run here.

## Open

- Fresh-browser walk-through on Preview 24 once merged: name with an email, Send, join from the email as that address, land on
  the handover page, Undo hidden.
- Demo mode has no Platypus-sent email (Gmail draft only), by design.
- Applying `20261213015000` (after `20261213010000`) needs Juanxi's yes.
- Small race until `20261213015000` is applied: if Undo lands between `join_club`'s insert and the join's account-email save, the
  handover record can be withdrawn while the membership row stays, leaving that account stuck under "one club per account". The
  migration's `revoke_withdrawn_handover` trigger cleans this up; until then fix such a row by hand (with Juanxi's yes).
- Without `20261213015000`, Platypus-sent handover emails go only to Preview allowlist addresses (no outbox row means no daily
  cap or delivery record); everyone else gets the draft/copy option.
