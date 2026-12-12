import { useMemo, useState } from "react"
import type { Person } from "../../data/types"
import { fmtShort } from "../../lib/dates"
import { onboardingCopy } from "../copy"
import { useFlow } from "../engine/useFlow"
import { ChannelIcon } from "./invitation/ChannelIcon"
import { fill } from "./invitation/choice"
import { MemberStrip } from "./invitation/MemberStrip"
import { previewPatch, previewProblem } from "./invitation/profile"
import { sampleTask } from "./invitation/sampleTask"
import { StepFooter } from "./invitation/StepFooter"
import { usePreview, type Preview } from "./invitation/usePreview"

const c = onboardingCopy.member.reminders
const TIMES: { value: "morning" | "evening"; label: string }[] = [{ value: "morning", label: c.morning }, { value: "evening", label: c.evening }]

/**
 * Member screen 2 of 3: when reminder emails arrive. Since 2026-12-12 (Juanxi) reminders go by email only: WhatsApp, SMS and the
 * phone field were removed, and the phone and ASU ID are set later in Settings. The example below is an email preview for a real
 * task of this club (sampleTask); it sends nothing. It is laid out once and only the arrival line changes with the time, on one
 * line of the same length, so switching Morning and Evening never moves or remounts it.
 */
export function Reminders() {
  const preview = usePreview()
  if (!preview.person) return null
  return <RemindersForm key={preview.person.id} preview={preview} person={preview.person} />
}

function RemindersForm({ preview, person }: { preview: Preview; person: Person }) {
  const flow = useFlow()
  const { state, role, stored, save, server, accountEmail } = preview
  const [remindAt, setRemindAt] = useState<"morning" | "evening">(stored?.remindAt ?? person.remindAt)
  const [error, setError] = useState("")
  const first = (stored?.name ?? person.name).trim().split(/\s+/)[0] ?? ""
  const address = ((server ? accountEmail : null) ?? stored?.email ?? person.email).trim()
  const task = useMemo(() => sampleTask(state, person, role), [state, person, role])
  const title = task?.title ?? c.fallbackTask
  const due = task?.due ? fmtShort(task.due) : null
  const subject = `${task?.event ? `${task.event}: ` : ""}${title}${due ? `, due ${due}` : ""}`
  const pick = (at: "morning" | "evening") => { setRemindAt(at); setError(""); save({ channel: "email", remindAt: at, phone: undefined }) }
  return <form noValidate className="ob-m-page" onSubmit={event => {
    event.preventDefault()
    const problem = previewProblem(state.people, person, previewPatch(person, stored, { channels: ["email"], remindAt }))
    if (problem) { setError(problem); return }
    save({ channel: "email", remindAt, phone: undefined }); flow?.next()
  }}>
    <section className="ob-card ob-m-card">
      <MemberStrip preview={preview} />
      <h1 id="ob-m-time-title">{c.title}</h1>
      <p className="ob-m-to" data-testid="reminder-address"><ChannelIcon channel="email" /><span>{address ? fill(c.to, { email: address }) : c.toNoAddress}</span></p>
      <div className="ob-m-seg" role="radiogroup" aria-labelledby="ob-m-time-title">
        {TIMES.map(o => <label key={o.value}><input type="radio" name="remindAt" value={o.value} checked={remindAt === o.value} onChange={() => pick(o.value)} /><span>{o.label}</span></label>)}
      </div>
      <p className="small muted">{c.quiet}</p>
      {error && <p id="ob-m-rem-error" role="alert" className="ob-m-error">{error}</p>}
      <div className="ob-m-sample" data-testid="sample-reminder">
        <p className="ob-m-sample-tag small muted">{c.example}</p>
        <article className="ob-m-mail" aria-label={c.example}>
          <p className="ob-m-mail-head small"><b>{c.from}</b><span className="muted" data-testid="sample-arrives">{remindAt === "morning" ? c.arrivesMorning : c.arrivesEvening}</span></p>
          <p className="ob-m-mail-subject" data-testid="sample-subject">{subject}</p>
          <p className="ob-m-mail-line">{first ? fill(c.hi, { name: first }) : c.hiNoName}</p>
          <p className="ob-m-mail-line">{due ? fill(c.due, { date: due }) : c.noDue}</p>
          <p className="ob-m-mail-line muted">{c.update}</p>
        </article>
      </div>
    </section>
    <StepFooter onBack={() => { flow?.back() }} />
  </form>
}
