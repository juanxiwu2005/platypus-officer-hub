# Phase B relational shadows

Migration `20261207004000_club_phase_b_entities.sql` adds service-only shadow tables. Existing clubs remain disabled until explicitly enabled. During Phase B, `clubs.state` remains the authority for reads and the existing compare-and-swap writers remain the authority for writes.

## Data contract

| Domain | Tables | Reconstruction and links |
|---|---|---|
| Events | `club_events` | Club-scoped event ID. Every event retains its own `workflowRun.snapshot`, including custom Plan edits and team names. A known template version is linked by composite FK. An independently pinned past workflow can still be read when its library version is absent. |
| Tasks | `club_tasks`, `club_task_dependencies` | Composite event, owner and dependency references link only within the same club. Dependency order and unresolved raw references are preserved. `club_entity_people` contains only FK target IDs. |
| Event budgets | `club_event_budgets`, `club_event_budget_lines`, `club_legacy_event_funding` | Event-native allocation, spent amount and spend-by values have queryable columns. Requested line items remain separate from allocation. The original top-level `funding` records keep their provenance and have no effect on the event-native amount. |
| Workflows | `club_workflow_templates`, `club_workflow_template_versions` | Draft and version data are independent of existing event runs. Versions have stable keys and retain source order. |
| Notifications | `club_notifications` | Recipient inbox and linked task are tenant-scoped. A general notice can have an empty task ID. Delivery outbox rows remain separate. |

Each entity keeps its source fields in a JSON payload where needed. The tables retain array order and distinguish absent keys, JSON nulls and empty arrays. Deleted-event Undo, other archives and unsupported extension fields remain in the untouched base. Time-oriented indexes use the source's ISO date strings without overwriting them. Money and quantity columns use PostgreSQL numerics.

## Service API

- `enable_club_phase_b(club_id, expected_version)` locks one club, starts shadow writes and compares an exact reconstruction at that version. A stale version does not enable the club. A current club can enable and still return false if comparison puts it on hold. Read status to distinguish those outcomes.
- `club_phase_b_status(club_id)` reports current, checked and projected versions, readiness and hold reasons. A ready result verifies an exact reconstruction against the current original in the same database snapshot. `club_phase_b_checks` records enable, disable and recorded hold transitions without storing raw data.
- `phase_b_base_state(state)` strips only the arrays projected by this migration. `restore_club_phase_b(club_id, expected_version, base_state)` composes an enabled shadow at the current matching version. Pass the base from that exact version. A diagnostic reconstruction can succeed with unresolved links, so use readiness as a separate gate. Phase A and Phase B project disjoint fields. A full comparison can apply both base helpers, then restore either set of fields first.
- `disable_club_phase_b(club_id, expected_version)` stops shadow writes for the selected club. It retains projected rows and comparison history for inspection. Existing live reads and writes continue through the original state. Re-enable at the latest version to reconcile the shadow and compare again.

The update trigger runs for versioned club saves, Preview reset and Playbook publication. Settings changes that leave entity collections unchanged can advance the projected version without rewriting entity rows. Entity changes only insert, update or remove affected rows within the selected club. The Phase B comparison still extracts and checks the club's full affected collections. C must keep the version and readiness check atomic with its chosen read, or use the source fallback when the check fails.

Dangling links, cyclic task dependencies and invalid event budget amounts retain their original values and set the relevant hold reason. Overspend is preserved for forecasting. Duplicate or malformed entity identities leave the last full projection in place and record the latest checked version. The source record still commits under the existing write rules. Resolve or review the reported source issue, then retry enable at its current version. The browser roles have no access to these tables or functions. The application must still enforce verified membership and view permissions before serving user-facing reads.

The isolated regression fixture is [phase_b_entities.sql](../../supabase/tests/phase_b_entities.sql). It exercises the migrations together, including malformed legacy references, conflicting writes, Playbook publication, Preview reset, tenant isolation, rollback and exact restoration.
