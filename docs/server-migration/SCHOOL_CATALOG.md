# School catalog and club bindings

Preview 24 Phase C adds a catalog read and an operator-managed link from each eligible club to one school, campus, calendar revision and rule-pack revision. The [migration](../../supabase/migrations/20261207006000_school_catalog.sql) uses the existing `schools` table. Campus slugs and revision labels are scoped to their parent, and composite foreign keys keep each binding inside that campus, school and club. Publishing a revision creates a new immutable row. Binding a revision creates a history row and advances the club's current pointer in one transaction.

## Bundled ASU records

The migration seeds ASU Tempe and freezes the already bundled data from [the calendar](../../src/engine/calendar.ts) and [the R01–R16 rule book](../../src/data/rules.ts). The embedded source commit is `c642d33e38e43efdc871a02646db9a5e77c7adbd`. The recorded calendar coverage is August 20, 2026 through May 6, 2028. The snapshot retains its projected Spring 2028 label, source URLs and historical verification dates. The rule pack contains sources with differing or unknown effective periods, so the seeded effective dates are open. The broader policy archive and Playbook keep their existing data paths. [Tempe campus](https://campus.asu.edu/tempe) · [Academic calendar](https://registrar.asu.edu/academic-calendar) · [Projected dates](https://registrar.asu.edu/projected-dates-future-semesters) · [Holiday schedule](https://cfo.asu.edu/holiday-schedule) · [Bundled sources](../RULES.md)

New and existing clubs begin with no catalog binding. The display name in a browser, blanket email-domain matching and the default time zone do not establish a specific club's campus. Confirm the campus from a club registration record or an approved operator record before linking it. Validate current policy sources separately before publishing another revision or choosing a different campus pack.

## Operator setup

1. Apply the migration to the intended environment and look up the exact club ID. Verify the club's campus and the desired revisions using your source record.
2. Look up `schools.slug = 'asu'`, its `school_campuses.slug = 'tempe'`, calendar `preview24-calendar-2026-10-27` and rule pack `preview24-rules-2026-10-23`. Keep the campus and school filters in both revision lookups. Use a privileged database connection.
3. Execute the binding function with the five UUIDs and a short operational reference. Use a reference to approved evidence and keep personal information out of this field. The reader excludes the evidence reference.
4. Sign in to the intended club and verify the binding through `GET /api/club/catalog?club=<club-id>` using the normal Supabase session bearer. Verify the school, campus and exact two revision IDs before using the catalog in another feature. A different club's account should receive `403`.

```sql
select public.bind_club_school_catalog(
  :club_id, :school_id, :campus_id, :calendar_revision_id, :rule_pack_revision_id,
  :approved_evidence_ref
);
```

The parameters above are placeholders for a trusted database client. A repeat of the current binding returns its ID. Each accepted change to the campus or versions records another history entry, and an attempt to change a club's existing school is refused. To return to a previous pair, bind that pair again using an updated approval reference. To withdraw the current pin entirely, the database operator can clear `clubs.school_catalog_binding_id` for that exact club while retaining the older binding rows and existing `school_id`. A verified school transfer needs a separate decision about historical policy and records.

## Reader and scheduling boundary

The endpoint returns `catalog.status` as `unbound` or `bound`. A bound result includes provenance and the exact versions. The SQL read checks the authenticated account's club membership and its current or incoming seat in the club record. An account without that access receives the same `403` for any club. There is no listing or mutation endpoint. Ordinary startup has no dependency on the catalog call or migration.

The response declares `appliesToScheduling: false`. Existing ASU scheduling, policy answers, club time zone and live event deadlines keep using their current implementation. A future school or campus can store its own versioned source data through this contract. A future scheduling rollout needs an explicit integration with the pinned campus versions, existing-event compatibility and a verified pack for that campus.

## Verification

[supabase/tests/school_catalog.sql](../../supabase/tests/school_catalog.sql) runs in a rollback transaction. It checks two fictional schools with identical labels for revisions and rules, different campuses, wrong-club bindings, same-account and cross-account reads, seat eligibility, retained binding history, unchanged club scheduling state and immutable revisions. The [server tests](../../src/server/schoolCatalog.test.ts) check token-derived identity, the club-scoped RPC, unbound and denied responses, and safe failure before the migration is available.
