# Private shared task attachments

Shared task submissions can include up to three files, 2 MiB each and 5 MiB total. The local draft keeps files on this device until the member submits. The authenticated server uploads each immutable file into the private bucket, then the task submission and its file references commit together. Members may download attachments associated with submissions visible to their own signed-in seat. A President may upload for an assigned task through the same editing permission as text submissions. Test views do not upload or download files for the simulated member.

## Enable in an isolated deployment

1. Apply `20261207002000_private_task_attachments.sql` after the earlier club migrations. It creates the private `club-task-attachments` bucket, a service-only metadata table and transactional functions. Direct bucket access from the anonymous and authenticated database roles is denied.
2. Keep the browser in server mode. Set `PLATYPUS_TASK_FILE_READS=on` in the chosen Netlify Functions environment with the same Supabase service configuration as club actions. Set `PLATYPUS_TASK_FILES=on` to enable new uploads. The upload flag also enables reads for existing deployments. To pause new uploads, remove `PLATYPUS_TASK_FILES` and leave `PLATYPUS_TASK_FILE_READS=on` so authorized members can still download saved files and expired staging objects can still be cleaned up. Refresh the browser after changing these settings. By default both flags are off. The browser demo still accepts local uploads.
3. Use fictional accounts in two clubs to check the lifecycle. Stage a file, confirm it cannot yet be downloaded, confirm the submit response, then download it from a second authorized device. Confirm another club and a revoked account cannot read it. Exercise a repeated upload, an unacknowledged task submission, a changed assignment and existing local attachment references.

File content is served as a download with private/no-store caching. The server checks the supported extension, expected signature or UTF-8 text, byte count and stored SHA-256 checksum. Normal document and image security checks still belong to the receiving device.

Unsubmitted uploads expire after 24 hours. The database limits reservations per account and club, and the scheduled Netlify function removes expired staging objects through the Storage API in bounded groups. Regular schedules run on a published deploy. Use Netlify's manual invocation or an isolated published staging site to verify the job. Published objects follow task history retention and are excluded from the staging cleanup. The storage administrator should remove attached objects through the Storage API when performing an approved club purge.

The member's explicit personal export includes available attachment bytes from their own submissions through the same private download check. If some files or drafts cannot be read, the export retains the available files and work and marks the task archive as incomplete.

Legacy inline files remain downloadable with their stored bytes. Older local-only files still depend on the originating device or a portable backup. Remove a newly attached local file and select it again if a stale reservation cannot be retried. The browser keeps the original draft until the submission is confirmed. Deleting a chart step and restoring it with client-supplied task work is unsupported in shared mode.

The offline fixtures are `src/server/handler.test.ts` and `supabase/tests/private_task_attachments.sql`. Hosted credentials, DNS and storage are separate from these checks.
