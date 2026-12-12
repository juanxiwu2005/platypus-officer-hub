# Optional product pilot analytics

Pilot collection is disabled by default. This feature measures product use by individually opted-in members of explicitly enrolled test clubs. It uses the normal verified Platypus sign-in. The operator is granted access separately in `pilot_admins`, not by holding a club role. No shared password is required.

| Measure | Collection and report |
| --- | --- |
| Section usage | An allowlisted section name, whether this sample starts a visit, and approximate visible and active seconds. |
| Task activity | Timestamps and counts of selected saved task actions from the existing server audit. The report starts at the later of enrollment and opt-in. |
| Time differences | The timestamps can be used to examine gaps between saved action batches. A batch may include more than one action, and the report cannot associate a specific action with a task or infer that the action completed it. |
| Identifiers | Operator-only reporting uses keyed club and club-scoped account codes. Those codes are pseudonyms. Reports retain the timestamps needed to analyze activity. |
| Excluded | Typed text, URL queries or IDs, member names, task titles, attachment contents, registration emails, precise activity events, tracking pixels and link-level email tracking. |

A section exposes time only while visible. Active time counts only while focused and within 30 seconds of a supported interaction. Sampling and browser throttling make durations estimates. The server caps visible time per account per UTC minute to reduce overlapping-tab inflation. Rows are unavailable to browsers directly. The admin dashboard at `/#/admin` shows pseudonymous summaries and paginated rows. **Download this page as CSV** downloads the current page.

Members can opt in or withdraw through **Settings → My preferences → Optional product pilot**. No product functionality requires opt-in. Withdrawal deletes the route samples, excludes activity from future pilot reports and does not delete the separate business audit. It cannot recall an operator CSV already downloaded. Pilot usage samples have a 90-day retention window. Task activity is read from existing audit metadata for the same window and has no second stored copy.

## Deployment dependencies

These settings are prerequisites for a separately approved pilot, not part of the Preview code change.

1. After a backup and isolated migration test, apply `20261212060000_pilot_usage_analytics.sql` to the approved database.
2. Add only agreed club IDs to `pilot_clubs`, and only the operator's confirmed account UUID to `pilot_admins`. A club must also have `is_test` enabled. Neither the database migration nor the code enrolls a club or grants a real account automatically.
3. In the approved deploy context set `VITE_PLATYPUS_PILOT_ANALYTICS=on`, `PLATYPUS_PILOT_ANALYTICS=on`, and a private `PLATYPUS_PILOT_PSEUDONYM_KEY` of at least 32 characters. Rotating the key breaks continuity of exported codes. Run the daily expiry function in a deploy context that supports Netlify scheduled functions by setting `PLATYPUS_PILOT_RETENTION=on` there. Keep retention active if intake is paused.
4. Check the refusal, opt-in, export and withdrawal path using fictional accounts and test clubs. Keep thesis and human-subject research use subject to the separate review and consent described in the Privacy Policy.

Confirmed mail delivery and behavioral engagement are different measurements. The existing delivery record does not tell whether an email was read or its links were clicked, and this feature adds no mail tracking. More specific task analytics need a separately approved, server-generated event tied to a pseudonymous task and allowlisted workflow step.
