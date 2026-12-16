# Phase C club storage cutover

Phase C introduces a single active storage layout per club. Legacy clubs read and write their full `clubs.state` document. A normalized club stores the compact base in that column and its private profiles, history, events, tasks, budgets, workflow versions and notices in the Phase A and B tables. New clubs start in legacy mode.

## Deployment and first club

1. Apply all release database migrations, including `20261207005000_club_phase_c_cutover.sql` and the assembled-read compatibility migration. All clubs remain in legacy mode.
2. Set the Netlify server variable `PLATYPUS_STORAGE_READS=assembled`. Redeploy and verify login, a versioned write, a task submission and the associated authorized reads while the club still uses legacy storage. Complete these checks in the target environment before selecting a club for activation.
3. Read `club_phase_c_status(club_id)` and record the current business version. Call `prepare_club_phase_c(club_id, expected_version)` to build and compare the two projections at that version. Preparation is repeatable. It leaves the club's active storage in legacy mode.
4. Check that `readyToActivate` is true at the current version. Read and resolve any `holdReasons` before proceeding. Run `activate_club_phase_c(club_id, expected_version)`. The function locks that club, rechecks both shadows and verifies an exact combined restore before switching modes. A competing write can make the expected version stale. Recheck and retry at the returned status version.
5. Confirm `storageMode = normalized` and `canRestore = true`. Repeat authorized read and write checks on this club before selecting another. The mode change keeps the same business version because the logical document is unchanged.

Normalized writes still use the existing membership checks and versioned server actions. The database splits the acknowledged version and verifies the complete reconstruction in the same transaction as the business write. Historical links can outlive their target. Their original values remain available in the assembled document, with the issue visible in status. Ambiguous entities and newly invalid values cannot replace a normalized document. Legacy maintenance RPCs only operate on full legacy documents.

`club_assembled_state(club_id, version, base, normalized)` expects all four arguments from the same club row. It returns SQL null if normalized projection metadata does not match the version or the assembled document fails its stored checksum. The workspace API and ordinary writes fail closed on that condition. Application reads require verified membership and the applicable visibility projection. The service-only audit table `club_phase_c_events` records successful mode switches, their version and the database session and role.

## Roll back one club

1. Read `club_phase_c_status(club_id)` and confirm `canRestore` at the current version. Call `rollback_club_phase_c(club_id, expected_version)`. It restores and verifies that exact latest version, including writes made after activation. Stale versions and mismatches leave the club in its current mode.
2. Confirm `storageMode = legacy`, then verify authorized access and a routine legacy write. A repeated rollback at the same legacy version returns success without writing another audit event.
3. Keep assembled reads enabled until every activated club is back in legacy mode. Disable `PLATYPUS_STORAGE_READS=assembled` or deploy an older app only after verifying that condition. Phase A and B projection tables can remain available for a later cutover.

The [native database fixture](../../supabase/tests/phase_c_cutover.sql) checks stale versions, mismatches, historical links, protected writes, exact rollback and club isolation with fictional records.
