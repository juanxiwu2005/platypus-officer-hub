import { useRef, useState } from "react"
import { useStore } from "../../data/store"
import { useServerSession } from "../../server/session"
import { presidentRole } from "../../data/structure"
import { onboardingCopy } from "../copy"
import { inviteUrl } from "./invite/links"
import { SetupScreen } from "./setup/Screen"

const c = onboardingCopy.founder.invite
type Kind = "email" | "chat"

/** Editable email and group chat examples: a real invitation on the server, the club's local preview otherwise. */
export function inviteText(kind: Kind, club: string, link: string, president: string, server = false): string {
  const body = server ? (kind === "email" ? c.serverEmailBody : c.serverChatBody) : (kind === "email" ? c.emailBody : c.chatBody)
  return body.replaceAll("{club}", club).replaceAll("{link}", link).replaceAll("{name}", president)
}

/**
 * Founder screen 6 offers editable email and group chat messages with the club's invitation link. On the server they invite officers to
 * choose their role and create an account; in the demo build they describe the browser profile the local preview needs.
 * The club already exists and the screen only copies text.
 */
export function Invite() {
  const { state } = useStore()
  const server = useServerSession()
  const area = useRef<HTMLTextAreaElement>(null)
  const [kind, setKind] = useState<Kind>("email")
  const [edited, setEdited] = useState<Partial<Record<Kind, string>>>({})
  const [copied, setCopied] = useState<{ what: "message" | "link"; ok: boolean } | null>(null)
  const link = inviteUrl(state.org.inviteCode, window.location.origin, window.location.pathname)
  const president = state.people.find(p => p.id === presidentRole(state.roles)?.holderId)?.name ?? ""
  const text = edited[kind] ?? inviteText(kind, state.org.name, link, president, !!server)
  const copy = async (what: "message" | "link") => {
    try { await navigator.clipboard.writeText(what === "message" ? text : link); setCopied({ what, ok: true }) }
    catch { setCopied({ what, ok: false }); area.current?.focus(); area.current?.select() }
  }
  return <SetupScreen id="ob-invite" title={server ? c.serverTitle : c.title} back={false}>
    <div className="ob7-invite">
      {!server && <p className="small muted">{c.localOnly}</p>}
      <div className="ob7-row is-spread">
        <div className="seg" role="group" aria-label={c.style}>
          <button type="button" aria-pressed={kind === "email"} onClick={() => { setKind("email"); setCopied(null) }}>{c.email}</button>
          <button type="button" aria-pressed={kind === "chat"} onClick={() => { setKind("chat"); setCopied(null) }}>{c.chat}</button>
        </div>
        {edited[kind] !== undefined && <button type="button" className="btn btn-quiet small" onClick={() => setEdited(e => { const { [kind]: _gone, ...rest } = e; void _gone; return rest })}>{c.reset}</button>}
      </div>
      {/* No key here: remounting the box would drop the focus and selection a failed copy relies on. */}
      <div className={`ob7-message${copied?.ok ? " is-copied" : ""}`}>
        <textarea ref={area} aria-label={c.text} rows={kind === "email" ? 12 : 4} value={text} onChange={e => { setEdited(x => ({ ...x, [kind]: e.target.value })); setCopied(null) }} />
      </div>
      <div className="ob7-row is-end">
        <p role="status" className="small muted ob7-status">{copied && !copied.ok ? c.copyFailed : ""}</p>
        <button type="button" className="btn" onClick={() => void copy("link")}>{copied?.what === "link" && copied.ok ? `✓ ${c.copied}` : c.copyLink}</button>
        <button type="button" className="btn btn-primary" onClick={() => void copy("message")}>{copied?.what === "message" && copied.ok ? `✓ ${c.copied}` : c.copyMessage}</button>
      </div>
    </div>
  </SetupScreen>
}
