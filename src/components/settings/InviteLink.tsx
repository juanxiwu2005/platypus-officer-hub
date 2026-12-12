import { useRef, useState } from "react"
import { onboardingCopy } from "../../onboarding/copy"
import { inviteUrl } from "../../onboarding/founder/invite/links"
import { useServerSession } from "../../server/session"

const c = onboardingCopy.founder.invite

/**
 * The club's invite link in Settings › People & teams. On the server it is a real invitation: anyone who opens it sees the open officer
 * positions, picks one and signs in. In the demo build it previews officer setup in this browser profile only.
 */
export function InviteLink({ code, club }: { code: string; club: string }) {
  const server = !!useServerSession()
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
    <p className="small muted">{server ? c.serverLinkNote.replace("{club}", club.trim() || "your club") : c.localOnly}</p>
    <label><span className="sr-only">{server ? c.serverLinkLabel : c.linkLabel}</span><input ref={input} readOnly value={url} onFocus={e => e.target.select()} /></label>
    <div className="action-row">
      <button type="button" className="btn" onClick={() => void copy()}>{c.copyLink}</button>
      {/* Opening the invitation while signed in as a member only says so; the demo build opens the officer preview. */}
      {!server && <a className="btn" href={url}>{c.open}</a>}
    </div>
    <p aria-live="polite" className="small muted">{copyStatus}</p>
  </div>
}
