import { useEffect, useRef, useState } from "react"
import { useNavigate } from "react-router-dom"
import { canLead } from "../../data/changeReview"
import { useStore } from "../../data/store"
import { archiveWorkspace, backUpWorkspace, workspaceArchive, workspaceCopies, type WorkspaceCopy } from "../../data/workspaceRecovery"
import { restoreTaskWorkArchive } from "../../taskDetails/archive"

export default function WorkspaceRecovery({ done }: { done: () => void }) {
  const { state, getState, tryDispatch } = useStore()
  const navigate = useNavigate()
  const [copies, setCopies] = useState<WorkspaceCopy[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const restoring = useRef(false)
  const active = useRef(false)
  const select = useRef<HTMLSelectElement>(null)
  useEffect(() => {
    active.current = true
    void workspaceCopies().then(items => {
      if (active.current) setCopies(items.sort((a, b) => b.savedAt - a.savedAt))
    }).catch(() => { /* Recovery storage may be unavailable. */ })
    return () => { active.current = false }
  }, [])
  useEffect(() => { if (selected) select.current?.focus() }, [selected])
  const available = copies.filter(copy => copy.inviteCode !== state.org.inviteCode)
  if (!available.length) return null

  const restore = async () => {
    if (restoring.current || !selected) return
    const current = getState()
    if (!canLead(current)) return
    restoring.current = true
    setBusy(true)
    setError("")
    try {
      const prior = await workspaceArchive(selected)
      if (!prior) throw new Error("This workspace copy could not be read.")
      // Older workspaces could share a draft/signing key. Stage under a fresh key in that case so the active draft files stay intact.
      const archive = prior.state.demoLinkKey !== current.demoLinkKey ? prior : {
        ...prior, state: { ...prior.state, demoLinkKey: Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, "0")).join("") },
      }
      const backup = await archiveWorkspace(current)
      if (!active.current) return
      const restored = await restoreTaskWorkArchive(archive)
      if (!active.current) return
      await backUpWorkspace(backup)
      if (!active.current) return
      if (getState() !== current || !tryDispatch({ type: "replace", state: restored })) throw new Error("The workspace could not be switched.")
      navigate("/")
      done()
    } catch {
      if (active.current) setError("Could not restore this workspace. Your current workspace is still open. Try again.")
    } finally {
      restoring.current = false
      if (active.current) setBusy(false)
    }
  }

  return selected === null ? <button type="button" className="btn small" onClick={() => setSelected(available[0].id)}>Restore a workspace</button>
    : <div className="stack">
      <label className="field">Saved workspace
        <select ref={select} value={selected} disabled={busy} onChange={event => { setSelected(event.target.value); setError("") }}>
          {available.map(copy => <option key={copy.id} value={copy.id}>{copy.name} · {new Date(copy.savedAt).toLocaleString()}</option>)}
        </select>
      </label>
      <p className="small muted">Your current workspace will be backed up before switching.</p>
      {error && <p className="small late-text" role="alert">{error}</p>}
      <div className="action-row">
        <button type="button" className="btn small" disabled={busy} onClick={() => { setSelected(null); setError("") }}>Cancel</button>
        <button type="button" className="btn btn-primary small" disabled={busy} onClick={() => { void restore() }}>Restore workspace</button>
      </div>
    </div>
}
