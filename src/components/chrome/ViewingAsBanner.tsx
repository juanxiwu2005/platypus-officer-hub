import { useState } from "react"
import { useStore } from "../../data/store"
import { useServerSession } from "../../server/session"
import { useViewAs } from "./useViewAs"
import { viewerRole } from "./viewAs"

const KEY = "platypus.viewingAs.hidden"
function readHidden(): string[] {
  try { const v = JSON.parse(window.sessionStorage.getItem(KEY) ?? "[]"); return Array.isArray(v) ? v.filter(x => typeof x === "string") : [] } catch { return [] }
}

/**
 * A slim line under the top bar while the app shows someone else's view (I12, DECISIONS.md §10): "Viewing as Maya Chen · Treasurer"
 * with "Back to me", in the browser demo and in server mode's member switching alike. In the demo the line can be hidden for this
 * browser session and this person only; in server mode it always shows, because changes are saved as that member.
 * The live region is always on the page, so a screen reader hears the line when it appears.
 */
export function ViewingAsBanner() {
  const { state } = useStore()
  const server = useServerSession()
  const { me, current, switchTo } = useViewAs()
  const [hidden, setHidden] = useState(readHidden)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState("")
  const person = state.people.find(p => p.id === current)
  const show = !!person && !!me && person.id !== me && (!!server || !hidden.includes(person.id))
  const backToPill = () => document.querySelector<HTMLButtonElement>("[data-testid=test-tools]")?.focus()
  const back = async () => {
    setPending(true); setError("")
    const result = await switchTo(null)
    setPending(false)
    if (result.ok) backToPill()
    else setError(result.message)
  }
  const hide = () => {
    if (!person) return
    const next = [...hidden, person.id]
    setHidden(next)
    try { window.sessionStorage.setItem(KEY, JSON.stringify(next)) } catch { /* storage unavailable: hidden until reload */ }
    backToPill()
  }
  const role = person ? viewerRole(state, person) : ""
  return <div className="viewing-as-slot" role="status" data-testid="viewing-as-slot">
    {show && <div className={`viewing-as${server ? " testing-as" : ""}`} data-testid="viewing-as">
      <p>Viewing as <b>{person.name || person.id}</b>{role ? ` · ${role}` : ""}</p>
      <button type="button" className="btn small" data-testid="back-to-me" disabled={pending} onClick={() => void back()}>Back to me</button>
      {error && <p className="small" role="alert">{error}</p>}
      {!server && <button type="button" className="btn btn-quiet icon-btn viewing-as-hide" aria-label="Hide this notice" data-testid="viewing-as-hide" onClick={hide}>
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5.5 5.5l9 9M14.5 5.5l-9 9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
      </button>}
    </div>}
  </div>
}
