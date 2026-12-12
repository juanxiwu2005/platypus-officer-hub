# Playbook handoff import

The Playbook import accepts approved club handoff materials. Current club officers can submit an original and view their own batches. The President can review the club's batches, edit and publish candidate experiences, and undo a publication. A club member cannot see another member's draft or original. The current President's role and membership are verified again when the club is saved.

The API accepts pasted text, text-based PDF, Word .docx, Word .doc, and a selected Google Drive document. Uploads are limited to 3 MB and 60,000 extracted characters. The PDF parser processes up to 80 pages. A scanned PDF needs a text-based copy or pasted text. Google Docs are archived as an immutable text export. Other Drive documents are archived as downloaded. Drive tokens are used only for the selected file and are kept out of the archive, database and AI request.

Since 2026-12-11 the Import form offers only **Paste text** and **Upload file** (Juanxi's request). The browser Drive picker (`googleDrivePicker.ts`) was removed; the server still accepts a Drive source, so the option can return without a server change.

The original goes to private Supabase Storage. Document extraction runs in a time- and memory-bounded worker. ASU AIR receives bounded sections of the approved material through the existing server adapter. Common contact patterns and URLs are masked. Detectable credentials and research or roster material stop processing before the AI request. The prompt requires source anchors and warns against unsupported claims, names, and historical deadlines. The server finds source links in the original sections cited by the model and omits links with credentials, query strings or fragments. Each club can start eight imports per day and retain up to 100 batches.

After submitting, an officer can leave the page and return to **Review import** when the drafts are ready. The President can edit a draft's question, category and tip, remove drafts, and select which drafts and links to import. Imported answers are club tips. Reviewed links appear in the club's answer details and are not attached to community submissions.

Publishing writes the selected experiences, the import receipt and the audit event in one database transaction. Replaying the same publish or undo request is safe. Undo removes experiences from that publication and preserves the private original. If an imported experience has since been edited, undo reports a conflict and leaves the Playbook untouched. It preserves questions another officer edited, answered or referenced.

## Preview configuration

1. Apply `supabase/migrations/20261206000000_playbook_imports.sql` to the Preview database after the previous club migrations. It creates the private Storage bucket and closed RPCs.
2. Configure the existing server-side Supabase and ASU AIR credentials for the same Preview context. The importer only accepts the ASU AIR endpoint at `https://openai.rc.asu.edu/v1`.
3. Enable `PLATYPUS_PLAYBOOK_IMPORT=on` for the intended Netlify context. The synchronous route stages an original before sending a signed job reference to the background function on the deploy's own HTTPS origin. If Netlify deploy protection requires a session, the signed reference is returned to the same-origin browser for dispatch. The worker rechecks the signature, expiry, and batch version before reading the original.
4. (Not used while the form hides Drive.) To use Drive, enable the Drive and Google Picker APIs and configure the application for its deploy origin. The browser grants per-file `drive.file` access. Pasting text and uploading documents use the same review flow.

The original must finish saving before extraction can start. If an upload was interrupted, resubmit the same source to the reserved import. A queued batch offers Retry after the dispatch grace period and an interrupted extraction offers Retry after its worker lease expires. An extraction can run at most three times for a batch.
