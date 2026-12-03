# Multi-club data architecture

## Decision and scope

The current baseline is Preview #21 at `55b3bbc`, including the completed Settings option B work, and the reviewed multi-club design. Use managed PostgreSQL as the authority for signed-in product data. Keep Netlify for the site and authenticated API. The pilot covers a shared task, synchronized personal preferences, and club-owned rules for reminders and deadlines. The pilot is enabled only in a dedicated test deployment. Its page has its own login and runs outside the demo state and study logger.

The approved Settings option B design is the compatibility baseline for the browser product. Its capability table, explicit role functions, sectioned saves and planned read-only views remain the source for those screens. The pilot exercises a limited capability set with a separately verified identity. Broader Settings behavior, programmatic school administration, events, file uploads, live mail and historical imports remain future milestones. [Settings overhaul decisions](../feedback-fix/SETTINGS_OVERHAUL_PLAN.md)

## Open-source evaluation

GitHub stars on December 2, 2026 are a measure of adoption, alongside license and fit. The pilot uses the official client and native PostgreSQL policies. [PostgreSQL row security](https://www.postgresql.org/docs/current/ddl-rowsecurity.html)

| Project | Stars | License | Decision |
| --- | ---: | --- | --- |
| [Supabase](https://github.com/supabase/supabase) | 115,770 | Apache-2.0 | Use Auth and PostgreSQL in the test project. Keep the platform's own user IDs independent of provider IDs. |
| [Supabase JS](https://github.com/supabase/supabase-js) | 4,625 | MIT | Reuse the browser SDK pinned in the earlier connection test for sign-in, refresh and current-session sign-out. |
| [PGlite](https://github.com/electric-sql/electric-pglite) | 16,404 | Apache-2.0 or PostgreSQL | Run the same SQL in a local PostgreSQL engine with synthetic users. |
| [Drizzle ORM](https://github.com/drizzle-team/drizzle-orm) | 36,515 | Apache-2.0 | Consider if query volume later justifies it. The initial migration and permission tests stay in plain SQL. |

## Ownership model

```mermaid
erDiagram
    SCHOOL ||--o{ CLUB : contains
    USER ||--o{ IDENTITY : authenticates_with
    USER ||--o{ MEMBERSHIP : joins_as
    CLUB ||--o{ MEMBERSHIP : contains
    MEMBERSHIP ||--o{ ROLE_TERM : holds
    CLUB ||--o{ CLUB_ROLE : defines
    CLUB_ROLE ||--o{ ROLE_TERM : assigns
    USER ||--o| USER_PREFERENCES : controls
    CLUB ||--o| CLUB_SETTINGS : configures
    CLUB ||--o{ TASK : owns
    MEMBERSHIP o|--o{ TASK : is_assigned
```

| Data | Owner and key | Design rule |
| --- | --- | --- |
| School and club | Stable UUIDs. A club has one school. | Add campuses and school policy versions when a second school needs its own calendar or rules. Club slugs are unique in a school. |
| User and identity | Platform UUID and unique verified provider issuer plus subject. | An email address can change. Membership and business records reference the platform identity. |
| Club membership | One row per account and club. Club-specific writes use `(club_id, membership_id)`. | A person can be a leader in one club and a member in another. Membership state gates access. |
| Club role and term | The club owns the role UUID, name, work function and permission key. A term binds the role to a same-club membership for a date range. | Renaming a role preserves privileges. One open term can hold a role seat. The test provisioner is responsible for historical or dated term overlaps. |
| Personal preferences | One row per platform user with language, theme, IANA time zone and version. | The user controls account preferences. A club-level preference or directory field can later use the membership as its owner. |
| Club settings | One row per club with deadline buffer, task length, reminder cap and mode, three ordered follow-up days and revision. | Leaders edit the rules. Active club members read them. An unset reminder choice remains unset. |
| Task | Club, creator and optional same-club assignee. A command has a stable request ID. | Tasks are visible to active pilot members of their club. Each assignee is a membership. |

Use UUIDs for identity, `date` for calendar deadlines and `timestamptz` for recorded instants. Add typed club defaults and membership overrides when that behavior enters the product. Keep account settings, directory data, manually entered availability and imported free/busy data in their own write scopes. Shared club policies can define defaults. Opt-outs and suppression remain effective across those defaults.

## Authorization and versioned updates

1. The browser signs in with email and password. Netlify accepts a bearer session and forwards it with the published project key to narrow PostgREST RPCs. PostgREST verifies the session. The database resolves the platform actor from the trusted issuer and subject. [Supabase Auth and row security](https://supabase.com/docs/guides/database/postgres/row-level-security)
2. Pilot business tables have row security enabled. Keep `platypus_private` outside the Supabase Data API exposed schemas. Authenticated requests use only the narrowly granted public functions. The functions check their actor, active membership, current leadership term and references before selecting or saving. `club_id` also appears in foreign keys to prevent attaching an assignee from another club.
3. Active members read the shared tasks and display names for their own club. A current president or vice president can create a task there. Account preferences are actor-scoped and compare the loaded revision before saving. The first writer increases the version and the second can reload and review the change.
4. The broader design separates creating, editing, cancelling and archiving events into individual capabilities. It retains history through a role change and limits school admins to granted scopes. Current demo behavior follows documented Settings decisions until those product features move into this model.

The club rules projection uses the ranges and defaults from `src/data/settingsDefaults.ts`. Its SQL checks also protect direct RPC calls. Each save replaces only this rules section at its expected revision, separately from personal preferences. The pilot stores the rules for later use by scheduling and email delivery. Only the signed-in account can update its own preferences. School staff, incoming members and former members will receive business access through their explicit scope and effective term when those flows are implemented. Role assignment, account linking and provisioning in the pilot are done administratively in the test project.

## First API slice

| Request | Result |
| --- | --- |
| `GET /api/data-pilot` | Available clubs, school names, task-create capability and the account's preferences |
| `GET /api/data-pilot?clubId=<uuid>` | The club's active member display names and up to 100 recent tasks |
| `POST /api/data-pilot` | Creates a task with a checked assignee and returns its stored record. Retrying the same request ID with the same input reuses that record. |
| `PATCH /api/data-pilot` | Saves actor-owned preferences with the expected revision. A stale revision produces a conflict. |
| `GET /api/data-pilot?clubId=<uuid>&section=rules` | Club rules and the current actor's edit permission. |
| `PATCH /api/data-pilot?clubId=<uuid>&section=rules` | Saves rule values and their expected version for a current club leader. A stale revision produces a conflict. |

## Test deployment and acceptance

This is a stacked change based on Preview #21. Keep it in a test deployment. Apply the [pilot foundation](../../supabase/migrations/20261202000100_platypus_data_pilot.sql) and then the [club rules migration](../../supabase/migrations/20261203000100_platypus_club_rules.sql) to the approved Supabase test project. If the foundation is already installed, apply the second migration. Create two confirmed test accounts in Supabase Auth, fill in the verified issuer and account UUIDs in a private copy of the [provisioning example](../../supabase/pilot/provision-example.sql), and run it once there. Supabase hosted projects typically use `https://<project-ref>.supabase.co/auth/v1` as the issuer. Keep the actual issuer and account mapping in the project. The fixture gives the first user an active leadership term in one club and an ordinary membership in the other school. The second user has membership only in the first club.

Enable the variables in `.env.example` together for the selected test deployment. `VITE_DATA_PILOT_ENABLED`, `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` belong in the Builds scope. `DATA_PILOT_ENABLED`, `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` belong in the Functions scope. Both URLs and publishable keys must point to the same Supabase project. Retain separate staging and production projects and environment values. Turning off the Netlify flags closes those entry points. Suspend the test accounts or remove the pilot RPC grants in the test project when the database surface also needs to be disabled. See [Netlify deploy contexts](https://docs.netlify.com/build/environment-variables/overview/).

1. Build and open `/#/data-pilot`. Sign in with a test account. Create a fictional task and assign it to the other authorized member. In a separate browser context, sign in as the assignee and read the saved task.
2. Switch to a different club. Verify that list, assignment and task creation reflect that club's rights. Sign out and verify the current session clears the pilot display.
3. Save an account preference, reload and confirm the stored value. In two sessions belonging to the same account, submit changes from the same revision and check that the stale save gives a conflict.
4. As a club leader, save the days-early value in **Club reminders & deadlines**. Check that a member can read it after reload and that a different club retains its own value. With two leader sessions on the same revision, save once and confirm the second session must reload before saving.
5. Run `npm run test:data-pilot` for local PostgreSQL policy checks, `npm test` for application tests, and `npm run typecheck:netlify` and `npm run build`. The local policy suite uses synthetic identities. Validate the actual Auth, deployed environment and PostgREST before live pilot access.

## Follow-on migration

Keep browser data in place until the scoped database flow is proven. Inventory authorized source devices and export business records through an allowlist. Stage one club at a time with namespaced legacy IDs and file checksums. Verify memberships, references, counts and sample deadlines before enabling new writes. Record the cutover and capture new writes if recovery is needed. Study data, demo links, calendar credentials and simulated email records require separate handling.

Next add event/task dependencies, immutable published rule and workflow versions, handoff history, object storage and an email outbox. App code will use stable data contracts and portable PostgreSQL migrations. Before broad rollout, test representative traffic for 100,000 accounts, 30,000 to 60,000 clubs and 10,000 daily email deliveries. Exercise restore and the full data access matrix.
