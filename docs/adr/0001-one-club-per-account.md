# ADR 0001: one club per account

- **Status:** accepted (Juanxi, 2026-12-05)
- **Sources:** `docs/settings-redesign/DECISIONS.md` §3c, §3d and §11.7; `docs/server-migration/PLAN.md`
- **Migration:** `supabase/migrations/20261205010000_one_club_per_account.sql` (not applied by the coding session)

## Context

In server mode an account signs in with Supabase and holds an officer seat in a club. The table `club_members(club_id, user_id,
person_id, is_admin)` was keyed by (club, account), so nothing stopped one account from creating or joining several clubs. The
app has no club switcher: it opens the remembered club or the first one. Juanxi decided that, for now, one member with one
account belongs to one club, and that per-club permissions for one person in several clubs come later. The data model must
stay ready for that later step, so that nobody builds on either "always one club" or "already multi-club".

**Correction to DECISIONS.md §3d.** It names "a unique constraint on `club_members.person_id`". In the schema, `person_id` is
the officer seat id inside one club. The same id repeats across clubs, and `unique (club_id, person_id)` already gives one
account per seat. The account is `user_id`. The intent, one account in one club, therefore needs the unique index on
`club_members.user_id`. A unique index on `person_id` would instead stop two different clubs from using the same seat id.

## Decision

1. **The database enforces it.** A unique index `club_members_one_club_per_account` on `club_members(user_id)`.
   `create_club` returns an outcome (`created` or `already_in_other_club`) and writes no club when the account already has
   one. `join_club` adds `already_in_other_club`. Joining the same club again stays `already_member`; `invalid` and `seat_taken`
   are unchanged. Concurrent requests for one account fall on the unique index and get the same outcome.
2. **The server enforces it too.** `/api/club/create` and `/api/club/join` (`src/server/handler.ts`) check the account's
   memberships first and answer 409 `already_in_other_club`, so the rule holds even before the migration is applied.
3. **The browser explains it.** A refused join or create shows "You already have a club", with Open my club and Sign out
   (`OneClub` in `src/server/client/AccountScreens.tsx`, words in `copy.ts`). The founder's setup stops sending after a refusal
   instead of retrying.
4. **No "Start a new club" in Club profile** (§3c). A fresh club for testing is a testing tool (§10). It must replace the
   content of the account's own test club (`REVIEW.md` §5 plans `POST /api/club/test/fresh`), not create a second membership.
5. **Applying the migration** needs the read-only check at the top of the file to return no rows, then a dry run of the file
   in a transaction that is rolled back (§11.7).

## Consequences

- An account has at most one membership. Testing two clubs needs two accounts (for example, the two-phone acceptance test).
- A person who already has a club and opens another club's invite link is refused with a plain message; the seat stays open.
- The schema stays multi-club ready, as §3d asks:
  - membership is its own table, `club_members(club_id, user_id, person_id, …)`, never a `club_id` column on an account;
  - every club-owned row carries `club_id` (`club_members`, `audit_events`; the club record itself is `clubs`);
  - permissions live per club, in the club record (`org.settings.permissions`), never per account;
  - `club_members_user_id_idx` stays, so lookups by account keep an index after the unique one is dropped.
- `GET /api/club/me` still returns a list of clubs, so the browser contract does not change when the rule is lifted.

## Future migration: several clubs per account

1. Drop the index: `drop index public.club_members_one_club_per_account;`.
2. Remove the `already_in_other_club` checks from `create_club`, `join_club` and the two handler cases, or keep them behind a
   per-school setting if some schools still want one club per account.
3. Add club switching in the app: a club picker after sign-in and in the account menu, using the existing `CLUB_KEY` memory of
   the last club opened. Every request already names its club.
4. Decide per-club permissions for one person in several clubs (DECISIONS.md §3d); they stay in each club's own record.
