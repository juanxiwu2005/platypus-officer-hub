import { useCallback, useEffect, useId, useRef, useState, type RefObject } from "react"
import { createPortal } from "react-dom"
import { MAX_ANSWER_TEXT, MAX_QUESTION_TEXT } from "../../data/playbook"
import { isolateDialog, trapTabKey } from "../../lib/focus"
import { handoffSourceLinks } from "../../lib/playbookSourceLinks"
import { PlaybookImportError, type ImportBatch, type ImportCandidate, type ImportSelection, type ImportSource, type ImportStatus, type ImportSummary, type PlaybookImportClient } from "../../server/client/playbookImport"
import { IMPORT_FILE_BYTES, IMPORT_TEXT_CHARACTERS } from "../../server/playbookImport/contract"
import { ConfirmDialog } from "../workflowLibrary/ConfirmDialog"
import "../../styles/pb-04-import.css"

interface Choice { id: string; label: string }
interface Props { client: PlaybookImportClient; categories: Choice[]; questions: Choice[]; buttonLabel?: string }
type Draft = ImportSelection & { include: boolean }

const labels: Record<ImportStatus, string> = {
  staged: "Queued", processing: "Reading document", review: "Ready for review",
  published: "Published", withdrawn: "Withdrawn", failed: "Needs attention",
}
const pending = (item: ImportSummary) => item.archiveReady && !item.retryable && (item.status === "staged" || item.status === "processing")
const statusLabel = (item: ImportSummary) => !item.archiveReady ? "Original needed" : item.retryable ? "Ready to retry" : labels[item.status]
const undoMessage = "Undo withdraws the experiences added by this import. The original stays in your club’s private archive."

function errorMessage(error: unknown) {
  if (error instanceof PlaybookImportError && error.conflicts?.length) {
    return `${error.message} Review the changed experiences in Playbook before making further changes.`
  }
  return error instanceof Error ? error.message : "Something went wrong. Try again."
}

export function PlaybookImportActions({ client, buttonLabel = "Import handoff", ...choices }: Props) {
  const openButton = useRef<HTMLButtonElement>(null)
  const reviewButton = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState<{ reviewId?: string } | null>(null)
  const [imports, setImports] = useState<ImportSummary[]>([])
  const [canPublish, setCanPublish] = useState(false)
  const [undo, setUndo] = useState<ImportSummary | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState("")
  const listRequest = useRef(0)
  const sync = useCallback(async () => {
    const request = ++listRequest.current
    const result = await client.list()
    if (request === listRequest.current) {
      setImports(result.imports)
      setCanPublish(result.canPublish)
    }
  }, [client])

  useEffect(() => {
    void sync().catch(() => { /* The editor can retry and display errors on demand. */ })
    return () => { listRequest.current++ }
  }, [sync])

  const processing = imports.some(pending)
  useEffect(() => {
    if (open || !processing) return
    const timer = window.setInterval(() => void sync().catch(() => undefined), 5_000)
    return () => window.clearInterval(timer)
  }, [open, processing, sync])

  const latest = imports.find(item => item.status === "published")
  const ready = imports.find(item => item.status === "review")
  const withdraw = async () => {
    if (!undo || busy) return
    setBusy(true)
    try {
      await client.undo(undo.id)
      setImports(items => items.map(item => item.id === undo.id ? { ...item, status: "withdrawn" } : item))
      void sync().catch(() => undefined)
      setUndo(null)
      setNotice("Imported experiences withdrawn. The private original is still archived.")
    } catch (error) {
      setNotice(errorMessage(error))
      setUndo(null)
    } finally { setBusy(false) }
  }
  return <>
    {canPublish && latest && <button type="button" className="btn small" onClick={() => { setNotice(""); setUndo(latest) }}>Undo import</button>}
    <button type="button" className="btn small" ref={openButton} onClick={() => { setNotice(""); setOpen({}) }}>{buttonLabel}</button>
    {ready && <button type="button" className="btn small" ref={reviewButton} onClick={() => { setNotice(""); setOpen({ reviewId: ready.id }) }}>Review import</button>}
    {notice && <p role="status" className="pbi-notice">{notice}</p>}
    {open && <ImportEditor client={client} {...choices} imports={imports} initialReviewId={open.reviewId} onClose={() => setOpen(null)}
      returnFocus={open.reviewId ? reviewButton : openButton} fallbackFocus={openButton} sync={sync} />}
    {undo && <ConfirmDialog title={`Undo ${undo.name}?`} message={undoMessage} confirmLabel="Undo import" danger busy={busy}
      onConfirm={() => void withdraw()} onCancel={() => { if (!busy) setUndo(null) }} />}
  </>
}

type Sync = () => Promise<void>

function ImportEditor({ client, categories, questions, imports, onClose, returnFocus, fallbackFocus, sync, initialReviewId }: Props & {
  imports: ImportSummary[]; onClose: () => void; returnFocus: RefObject<HTMLButtonElement>; fallbackFocus: RefObject<HTMLButtonElement>; sync: Sync; initialReviewId?: string
}) {
  const box = useRef<HTMLDivElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const batchHeading = useRef<HTMLHeadingElement>(null)
  const originalLink = useRef<HTMLAnchorElement>(null)
  const title = useId()
  const [canPublish, setCanPublish] = useState(false)
  const [tab, setTab] = useState<"new" | "history">(initialReviewId ? "history" : "new")
  const [batch, setBatch] = useState<ImportBatch | null>(null)
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [selected, setSelected] = useState<string | null>(null)
  const [busy, setBusy] = useState(!!initialReviewId)
  const [choosingSource, setChoosingSource] = useState(false)
  const [error, setError] = useState("")
  const [originalUrl, setOriginalUrl] = useState("")
  const [undo, setUndo] = useState(false)
  const batchId = batch?.id
  const awaitingReview = !!batch && pending(batch)
  const missingOriginal = batch && !batch.archiveReady ? batch : null

  useEffect(() => {
    const dialog = box.current
    if (!dialog) return
    const opener = returnFocus.current
    const restore = isolateDialog(dialog)
    const overflow = document.body.style.overflow
    document.body.style.overflow = "hidden"
    closeButton.current?.focus()
    const keys = (event: KeyboardEvent) => {
      if (dialog.inert) return
      trapTabKey(event, dialog)
      if (event.key === "Escape") { event.preventDefault(); event.stopImmediatePropagation(); closeButton.current?.click() }
    }
    document.addEventListener("keydown", keys, true)
    return () => {
      document.removeEventListener("keydown", keys, true)
      document.body.style.overflow = overflow
      restore()
      if (opener?.isConnected) opener.focus()
      else fallbackFocus.current?.focus()
    }
  }, [returnFocus, fallbackFocus])

  useEffect(() => {
    if (!initialReviewId) return
    let active = true
    void client.load(initialReviewId).then(result => {
      if (active) accept(result.batch, result.canPublish)
    }).catch(failure => { if (active) setError(errorMessage(failure)) }).finally(() => { if (active) setBusy(false) })
    return () => { active = false }
  }, [client, initialReviewId])

  useEffect(() => {
    if (tab !== "history" || batchId || busy) return
    let active = true
    void sync().catch(failure => { if (active) setError(errorMessage(failure)) })
    return () => { active = false }
  }, [sync, tab, batchId, busy])

  useEffect(() => { if (batchId) batchHeading.current?.focus() }, [batchId])
  useEffect(() => { if (originalUrl) originalLink.current?.focus() }, [originalUrl])

  useEffect(() => {
    if (!batchId || !awaitingReview) return
    let active = true
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try {
        const result = await client.load(batchId)
        if (!active) return
        setError("")
        accept(result.batch, result.canPublish)
        if (pending(result.batch)) timer = setTimeout(poll, 2000)
        else void sync().catch(() => undefined)
      } catch (failure) {
        if (!active) return
        setError(errorMessage(failure))
        timer = setTimeout(poll, 5000)
      }
    }
    timer = setTimeout(poll, 1200)
    return () => { active = false; clearTimeout(timer) }
  }, [batchId, awaitingReview, client, sync])

  function accept(next: ImportBatch, permission: boolean) {
    setBatch(next)
    setCanPublish(permission)
    if (next.status === "review") {
      setDrafts(Object.fromEntries(next.candidates.map(candidate => [candidate.id, {
        id: candidate.id, question: candidate.question, category: candidate.category, experience: candidate.experience,
        questionId: candidate.questionId, include: true, sourceLinks: handoffSourceLinks(candidate.sourceLinks),
      }])))
      setSelected(next.candidates[0]?.id ?? null)
    }
  }

  async function run(action: () => ReturnType<PlaybookImportClient["load"]>, refresh = false) {
    if (busy) return
    setBusy(true)
    setError("")
    try {
      const result = await action()
      accept(result.batch, result.canPublish)
      setOriginalUrl("")
      setUndo(false)
      if (refresh) void sync().catch(() => undefined)
    } catch (failure) { setError(errorMessage(failure)) }
    finally { setBusy(false) }
  }

  function showHistory() {
    setTab("history")
    setBatch(null)
    setOriginalUrl("")
    setError("")
  }
  const chosen = selected ? batch?.candidates.find(candidate => candidate.id === selected) : undefined
  const available = batch?.candidates.filter(candidate => drafts[candidate.id]) ?? []
  const included = Object.values(drafts).filter(candidate => candidate.include)
  const publishable = included.length > 0 && included.every(draft => (draft.questionId || draft.question.trim()) && draft.experience.trim())
  const update = (draft: Draft) => setDrafts(previous => ({ ...previous, [draft.id]: draft }))
  const remove = (id: string) => {
    setDrafts(previous => Object.fromEntries(Object.entries(previous).filter(([candidateId]) => candidateId !== id)))
    setSelected(available.find(candidate => candidate.id !== id)?.id ?? null)
  }

  return createPortal(<div className="pbi-backdrop">
    <div className="pbi-panel" role="dialog" aria-modal="true" aria-labelledby={title} ref={box} data-ui-log="skip">
      <header className="pbi-header">
        <h2 id={title}>Import handoff</h2>
        <button type="button" className="btn small" ref={closeButton} onClick={onClose} disabled={busy || choosingSource}>Close</button>
      </header>
      <nav className="pbi-tabs seg" aria-label="Handoff imports">
        <button type="button" aria-pressed={tab === "new" && !batch} disabled={busy || choosingSource} onClick={() => { setTab("new"); setBatch(null); setError("") }}>New import</button>
        <button type="button" aria-pressed={tab === "history" || !!batch} disabled={busy || choosingSource} onClick={showHistory}>Import history</button>
      </nav>
      <main className="pbi-content" aria-busy={busy}>
        {error && <p className="pbi-error" role="alert">{error}</p>}
        {!batch && tab === "history" && (imports.length ? <ul className="pbi-history">
          {imports.map(item => <li key={item.id}>
            <button type="button" className="btn pbi-history-row" disabled={busy} onClick={() => void run(() => client.load(item.id))}>
              <strong>{item.name}</strong><span>{statusLabel(item)}</span>
            </button>
          </li>)}
        </ul> : <p>No imports yet.</p>)}
        {batch && <>
          <div className="pbi-batch-head">
            <div><h3 ref={batchHeading} tabIndex={-1}>{batch.name}</h3><p role="status">{statusLabel(batch)}{batch.publishedCount && batch.status === "published" ? ` · ${batch.publishedCount} ${batch.publishedCount === 1 ? "experience" : "experiences"}` : ""}</p></div>
            {batch.archiveReady && (originalUrl ? <a className="btn small" ref={originalLink} href={originalUrl} target="_blank" rel="noopener noreferrer">Download private original</a>
              : <button type="button" className="btn small" disabled={busy} onClick={() => {
                setBusy(true); setError("")
                void client.original(batch.id).then(result => setOriginalUrl(result.url)).catch(failure => setError(errorMessage(failure))).finally(() => setBusy(false))
              }}>Get private original</button>)}
          </div>
          {awaitingReview && <p>You can close this window and come back later. Select Review import in Playbook when it’s ready.</p>}
          {missingOriginal && <p>{missingOriginal.canResubmit
            ? "The original did not finish saving. Submit the same source to resume this import."
            : "Ask the original submitter to finish adding the source."}</p>}
          {batch.error && <p>{batch.error}</p>}
          {batch.retryable && <button type="button" className="btn" disabled={busy} onClick={() => void run(() => client.retry(batch.id))}>Try reading again</button>}
          {batch.status === "review" && <>
            <p>{canPublish ? "Check the source and edit each experience before publishing." : "Your President can review and publish this import."}</p>
            {available.length === 0 && <p>{batch.candidates.length ? "All drafts were removed from this review." : "No experiences were found in this document."}</p>}
            {!!available.length && <div className="pbi-review">
              <ul className="pbi-candidates" aria-label="Candidate experiences">
                {available.map(candidate => <li key={candidate.id}>
                  <button type="button" aria-pressed={candidate.id === selected} onClick={() => setSelected(candidate.id)}>
                    <strong>{drafts[candidate.id]?.question || candidate.question}</strong>
                    {canPublish && <span>{drafts[candidate.id]?.include ? "Included" : "Skipped"}</span>}
                  </button>
                </li>)}
              </ul>
              {chosen && drafts[chosen.id] && <CandidateEditor key={chosen.id} candidate={chosen} draft={drafts[chosen.id]} onChange={update}
                categories={categories} questions={questions} disabled={!canPublish || busy} onRemove={() => remove(chosen.id)} />}
            </div>}
          </>}
          {batch.status === "withdrawn" && <p>The private original is still archived.</p>}
        </>}
        {((!batch && tab === "new") || missingOriginal?.canResubmit) && <SourceForm
          key={missingOriginal?.id ?? "new"} recovery={missingOriginal} busy={busy} onPreparing={setChoosingSource} submit={(id, source) => run(() => client.submit(id, source), true)} />}
      </main>
      {batch && canPublish && (batch.status === "review" || batch.status === "published") && <footer className="pbi-footer">
        {batch.status === "review"
          ? <button type="button" className="btn btn-primary" disabled={!publishable || busy} onClick={() => void run(() =>
            client.publish(batch.id, included.map(({ include: _include, sourceLinks, ...item }) =>
              ({ ...item, ...(sourceLinks?.length ? { sourceLinks } : {}) }))), true)}>{included.length === available.length ? "Import all" : `Import selected (${included.length})`}</button>
          : undo
            ? <><p>{undoMessage}</p><button type="button" className="btn" disabled={busy} onClick={() => setUndo(false)}>Cancel</button>
              <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void run(() => client.undo(batch.id), true)}>Confirm undo</button></>
            : <button type="button" className="btn" disabled={busy} onClick={() => { setUndo(true); setError("") }}>Undo import</button>}
      </footer>}
    </div>
  </div>, document.body)
}

/**
 * Where an import comes from: pasted text or an uploaded file. The Google Drive option was removed from the form on
 * 2026-12-11 (Juanxi asked to keep only pasted text and file upload for now); the server still accepts a Drive source, so it can come back later.
 */
type FormKind = Exclude<ImportSource["kind"], "drive">

function SourceForm({ busy, recovery, submit, onPreparing }: {
  busy: boolean; recovery: ImportBatch | null; submit: (id: string, source: ImportSource) => Promise<void>
  onPreparing: (busy: boolean) => void
}) {
  const [kind, setKind] = useState<FormKind>("text")
  const [name, setName] = useState(recovery?.name ?? "")
  const [text, setText] = useState("")
  const [file, setFile] = useState<File | null>(null)
  const [preparing, setPreparing] = useState(false)
  const [consent, setConsent] = useState(false)
  const [error, setError] = useState("")
  const id = useRef<string | null>(null)
  const validFile = !!file && /\.(pdf|docx?)$/i.test(file.name) && file.size > 0 && file.size <= IMPORT_FILE_BYTES
  const ready = kind === "text" ? !!name.trim() && text.trim().length >= 25 : validFile
  const changeSource = () => { id.current = null; setConsent(false); setError("") }

  function changeKind(next: FormKind) {
    if (next === kind) return
    changeSource()
    setKind(next)
    setFile(null)
  }

  async function send() {
    if (!consent || !ready || busy || preparing) return
    setError("")
    setPreparing(true)
    onPreparing(true)
    try {
      let source: ImportSource
      if (kind === "text") source = { kind, name: name.trim(), text }
      else if (file) source = { kind, file }
      else return
      const requestId = recovery?.id ?? (id.current ??= crypto.randomUUID())
      await submit(requestId, source)
    } catch (failure) { setError(errorMessage(failure)) }
    finally { setPreparing(false); onPreparing(false) }
  }

  return <form className="pbi-form" onSubmit={event => { event.preventDefault(); void send() }}>
    <fieldset disabled={busy || preparing}>
      <legend>Source</legend>
      <div className="seg pbi-source-options" role="group" aria-label="Source type">
        {([{ id: "text", label: "Paste text" }, { id: "file", label: "Upload file" }] as const).map(option =>
          <button type="button" key={option.id} aria-pressed={kind === option.id} onClick={() => changeKind(option.id)}>{option.label}</button>)}
      </div>
      {kind === "text" && <>
        <label className="field"><span>Document name</span><input value={name} maxLength={120} onChange={event => { changeSource(); setName(event.target.value) }} required /></label>
        <label className="field"><span>Handoff text</span><textarea rows={9} value={text} minLength={25} maxLength={IMPORT_TEXT_CHARACTERS} onChange={event => { changeSource(); setText(event.target.value) }} required /></label>
      </>}
      {kind === "file" && <>
        <label className="field"><span>Handoff file</span><input type="file" accept=".pdf,.doc,.docx" onChange={event => { changeSource(); setFile(event.target.files?.[0] ?? null) }} required /></label>
        <p>PDF or Word (.doc or .docx), up to 3 MB.</p>
        {file && !validFile && <p className="pbi-error" role="alert">Choose a non-empty PDF or Word file of up to 3 MB.</p>}
      </>}
      <label className="pbi-check"><input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} />
        <span>I have permission to share this document and have removed sensitive information.</span></label>
      <p>ASU AI drafts experiences for your President to review. The source is kept in your club’s private archive.</p>
      {error && <p className="pbi-error" role="alert">{error}</p>}
      <button type="submit" className="btn btn-primary" disabled={!ready || !consent || preparing || busy}>
        {recovery ? "Resume import" : "Submit for review"}
      </button>
    </fieldset>
  </form>
}

function CandidateEditor({ candidate, draft, categories, questions, disabled, onChange, onRemove }: {
  candidate: ImportCandidate; draft: Draft; categories: Choice[]; questions: Choice[]; disabled: boolean; onChange: (draft: Draft) => void; onRemove: () => void
}) {
  const links = handoffSourceLinks(candidate.sourceLinks)
  return <div className="pbi-candidate">
    <fieldset disabled={disabled}>
      <legend className="sr-only">Selected experience</legend>
      {!disabled && <label className="pbi-check"><input type="checkbox" checked={draft.include} onChange={event => onChange({ ...draft, include: event.target.checked })} /> Include in this import</label>}
      <label className="field"><span>Playbook question</span><select value={draft.questionId ?? ""} onChange={event => onChange({ ...draft, questionId: event.target.value || undefined })}>
        <option value="">Create a question</option>
        {draft.questionId && !questions.some(question => question.id === draft.questionId) && <option value={draft.questionId}>Question no longer available</option>}
        {questions.map(question => <option value={question.id} key={question.id}>{question.label}</option>)}
      </select></label>
      {!draft.questionId && <>
        <label className="field"><span>Question</span><input maxLength={MAX_QUESTION_TEXT} value={draft.question} onChange={event => onChange({ ...draft, question: event.target.value })} /></label>
        <label className="field"><span>Category</span><select value={draft.category} onChange={event => onChange({ ...draft, category: event.target.value })}>
          {categories.map(category => <option value={category.id} key={category.id}>{category.label}</option>)}
        </select></label>
      </>}
      <label className="field"><span>Experience</span><textarea rows={6} maxLength={MAX_ANSWER_TEXT} value={draft.experience} onChange={event => onChange({ ...draft, experience: event.target.value })} /></label>
      {links.map((url, index) => <div className="action-row" key={url}>
        {!disabled && <label className="pbi-check"><input type="checkbox" checked={draft.sourceLinks?.includes(url) ?? false}
          onChange={event => onChange({ ...draft, sourceLinks: links.filter(link => link === url ? event.target.checked : draft.sourceLinks?.includes(link)) })} /> Include source {index + 1}</label>}
        <a className="small" href={url} title={url} target="_blank" rel="noreferrer">Open {new URL(url).hostname} ↗</a>
      </div>)}
      {!disabled && <button className="btn btn-quiet small" type="button" onClick={onRemove}>Remove draft</button>}
    </fieldset>
    {(candidate.appliesWhen || candidate.observedResult) && <dl className="pbi-context">
      {candidate.appliesWhen && <><dt>Applies when</dt><dd>{candidate.appliesWhen}</dd></>}
      {candidate.observedResult && <><dt>Observed result</dt><dd>{candidate.observedResult}</dd></>}
    </dl>}
    {candidate.reviewFlags.length > 0 && <ul className="pbi-flags">{candidate.reviewFlags.map(flag => <li key={flag}>{flag}</li>)}</ul>}
    {candidate.sourceAnchors.map(anchor => <details className="pbi-anchor" key={anchor.id}><summary>{anchor.label}</summary><blockquote>{anchor.text}</blockquote></details>)}
  </div>
}
