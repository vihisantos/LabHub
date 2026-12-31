# Chamados photo purge — QStash cutover

The legacy GitHub Actions daily schedule is being removed; keep `workflow_dispatch` as a manual recovery path. Production QStash schedule: every Sunday at 06:30 UTC / 03:30 America/Sao_Paulo (`30 6 * * 0`). No changes to notification ticks or retention policy.

1. Merge and verify production deployment. New signed route POST https://labhub.capybaraholding.com.br/api/chamados/photos/qstash/purge with exact body {"job":"labhub-chamados-photos-purge","version":1}. Only production and the configured production Supabase are allowed; signature binds fixed URL and body. No credentials in body or URL.
2. With LABHUB_QSTASH_PHOTO_PURGE_ENABLED unset/0, publish one signed message using QStash; verify HTTP 200, dry_run=true, zero failures, and counts in logs or response. Signed explicit dry-run body {"job":"labhub-chamados-photos-dry-run","version":1} always stays read-only.
3. After validating dry-run results, activate production flag=1 and redeploy. Publish one signed purge message and verify the actual response, zero failures, and expected deletion counts. The weekly schedule can remain configured; it will perform the same retention-checked cleanup every Sunday. Shared Redis lease rejects overlapping destructive requests with 503 for retry.
4. Keep the legacy daily GitHub Actions schedule removed only after confirming the QStash schedule is active. Preserve workflow_dispatch as manual recovery. Rollback: restore legacy schedule first, disable flag and redeploy, then pause QStash schedule. No orphan cleanup, changes to profile assets, or changes to the other QStash schedules.

Lease TTL is 900 seconds; no cross-service transaction exists. Keep existing bounded batch and retention checks. The cleanup scans nonempty photo references and only processes eligible tickets/events according to the existing closed-ticket retention rule; tickets without photos do not become deletion candidates. Monitor the first live weekly execution and delivery logs separately from HTTP unit tests.

## Read budget

Two paginated reads for an empty/small scan: nonempty ticket photo references, then nonempty/non-`[]` event photo references with embedded parent ticket via `ticket_events_ticket_id_fkey`. Do not filter by terminal status at the database level: active references must protect shared assets. Missing or inconsistent parent snapshots fail closed. Eligibility and pre-delete checks remain unchanged. `tickets_scanned` counts eligible referenced parents, not every terminal ticket. Additional reads and patches depend on eligible assets and page count.
