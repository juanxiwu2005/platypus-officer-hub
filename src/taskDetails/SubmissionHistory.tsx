import { useEffect, useId, useMemo, useRef, useState } from "react"
import { useStore } from "../data/store"
import type { Node } from "../data/types"
import { ClubApiError } from "../server/client/api"
import { useServerSession } from "../server/session"
import { downloadTaskAttachment } from "./attachments"
import type { SubmissionHistoryClient, SubmissionHistoryItem, SubmissionHistoryQuery } from "./contracts"

export function SubmissionHistory({ node, revision }: { node: Node; revision: number }) {
  const client = useServerSession()?.submissionHistory
  const { state } = useStore()
  const scope = state.memberReadScope ?? ""
  const query = useMemo(() => ({ nodeId: node.id, revision, scope }), [node.id, revision, scope])
  if (!client || !scope || !node.priorSubmissionCount) return null
  return <HistoryDisclosure key={`${node.id}:${revision}:${scope}`} client={client} query={query} />
}

function HistoryDisclosure({ client, query }: { client: SubmissionHistoryClient; query: SubmissionHistoryQuery }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  return <section aria-label="Submission history">
    <button type="button" className="btn small" aria-controls={id} aria-expanded={open} onClick={() => setOpen(value => !value)}>Submission history</button>
    <div id={id} hidden={!open}>{open && <Pages client={client} query={query} />}</div>
  </section>
}

function Pages({ client, query }: { client: SubmissionHistoryClient; query: SubmissionHistoryQuery }) {
  const taskFiles = useServerSession()?.taskFiles
  const { state } = useStore()
  const [entries, setEntries] = useState<SubmissionHistoryItem[]>([])
  const [next, setNext] = useState<string | null>(null)
  const [pageRequest, setPageRequest] = useState<{ after?: string }>({})
  const [loading, setLoading] = useState(true)
  const [downloading, setDownloading] = useState(false)
  const [pageError, setPageError] = useState("")
  const [fileError, setFileError] = useState("")
  const [changed, setChanged] = useState(false)
  const fileRequest = useRef<AbortController | null>(null)

  function handleChanged(error: unknown) {
    if (!(error instanceof ClubApiError) || error.reason !== "history_changed") return false
    setEntries([])
    setNext(null)
    setChanged(true)
    return true
  }

  useEffect(() => {
    return () => fileRequest.current?.abort()
  }, [])
  useEffect(() => {
    const controller = new AbortController()
    const cursor = pageRequest.after
    void client.page({ ...query, after: cursor }, controller.signal).then(page => {
      if (controller.signal.aborted) return
      setEntries(current => cursor ? [...current, ...page.entries] : page.entries)
      setNext(page.next)
      setLoading(false)
    }, error => {
      if (controller.signal.aborted) return
      if (!handleChanged(error)) setPageError("Submission history could not be opened.")
      setLoading(false)
    })
    return () => controller.abort()
  }, [client, query, pageRequest])

  function loadMore() {
    if (!next || loading) return
    setLoading(true)
    setPageError("")
    setPageRequest({ after: next })
  }

  function retryPage() {
    // Retry the same cursor without clearing earlier visible entries.
    setLoading(true)
    setPageError("")
    setPageRequest(current => ({ ...current }))
  }

  async function download(submissionId: string, fileId: string) {
    if (fileRequest.current) return
    const controller = new AbortController()
    fileRequest.current = controller
    setFileError("")
    setDownloading(true)
    try {
      const { file } = await client.file(query, submissionId, fileId, controller.signal)
      if (!controller.signal.aborted) await downloadTaskAttachment(file, undefined, taskFiles ? () => taskFiles.downloadTaskFile(query.nodeId, file.id) : undefined)
    } catch (error) {
      if (!controller.signal.aborted && !handleChanged(error)) setFileError("This saved attachment could not be downloaded.")
    } finally {
      if (!controller.signal.aborted) setDownloading(false)
      if (fileRequest.current === controller) fileRequest.current = null
    }
  }

  return <>
    {!!entries.length && <ul className="task-file-list">
      {entries.map(entry => <li key={entry.id}>
        <article>
          <p className="small muted">{state.people.find(person => person.id === entry.authorId)?.name ?? "Former teammate"} · {entry.savedOn}</p>
          <p className="task-submission-readback">{entry.details || "No note added."}</p>
          {!!entry.files.length && <ul className="task-file-list" aria-label="Attachments">
            {entry.files.map(file => <li key={file.id}><button type="button" className="task-file-download" disabled={downloading}
              aria-label={`Download ${file.name}`} onClick={() => void download(entry.id, file.id)}>{file.name}</button></li>)}
          </ul>}
        </article>
      </li>)}
    </ul>}
    {loading && <p className="small muted" role="status">Loading history…</p>}
    {!entries.length && !loading && !pageError && !changed && <p className="small muted">No older submissions.</p>}
    {changed && <p className="small muted" role="alert">This task or your access changed. Close and reopen its history.</p>}
    {pageError && <p className="small late-text" role="alert">{pageError} <button type="button" className="btn small" onClick={retryPage}>Retry</button></p>}
    {fileError && !changed && <p className="small late-text" role="alert">{fileError}</p>}
    {next && !pageError && !changed && <button type="button" className="btn small" onClick={loadMore} disabled={loading}>Load older submissions</button>}
  </>
}
