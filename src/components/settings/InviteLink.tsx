import { useRef, useState } from "react"
import { onboardingCopy } from "../../onboarding/copy"
import { inviteUrl } from "../../onboarding/founder/invite/links"

const c = onboardingCopy.founder.invite

export function InviteLink({ code }: { code: string }) {
  const url = inviteUrl(code, window.location.origin, window.location.pathname)
  const input = useRef<HTMLInputElement>(null)
  const [copyStatus, setCopyStatus] = useState("")
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url)
      setCopyStatus(c.copied)
    } catch {
      input.current?.focus()
      input.current?.select()
      setCopyStatus(c.copyFailed)
    }
  }

  return <div className="form-stack">
    <p className="small muted">{c.localOnly}</p>
    <label><span className="sr-only">{c.linkLabel}</span><input ref={input} readOnly value={url} onFocus={e => e.target.select()} /></label>
    <div className="action-row">
      <button type="button" className="btn" onClick={() => void copy()}>{c.copyLink}</button>
      <a className="btn" href={url}>{c.open}</a>
    </div>
    <p aria-live="polite" className="small muted">{copyStatus}</p>
  </div>
}
