import { useId } from "react"
import { MAX_ANSWER_TEXT } from "../../data/playbook"

/**
 * The answer part of both Playbook forms in Details (New question, Add your experience): the answer type (Tip or Club rule, only for
 * the club's managers, as a `.seg` choice like the app's other choices), the text and the demo note.
 */
export function AnswerFields({ manage, kind, setKind, text, setText, label = "Answer", autoFocus }: {
  manage: boolean
  kind: "club" | "experience"
  setKind: (k: "club" | "experience") => void
  text: string
  setText: (t: string) => void
  label?: string
  autoFocus?: boolean
}) {
  const id = useId()
  return <>
    {manage && <div className="field pb-kind">
      <span id={`${id}-kind`}>Answer type</span>
      <div className="seg" role="group" aria-labelledby={`${id}-kind`} aria-describedby={`${id}-kind-hint`} data-testid="pb-kind">
        {(["experience", "club"] as const).map(k => <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}>{k === "club" ? "Club rule" : "Tip"}</button>)}
      </div>
      <span className="small muted" id={`${id}-kind-hint`}>Club rule: what the club always does. Tip: what worked for you.</span>
    </div>}
    <label className="field">
      <span>{label}</span>
      <textarea rows={4} maxLength={MAX_ANSWER_TEXT} value={text} onChange={e => setText(e.target.value)} autoFocus={autoFocus} aria-describedby={`${id}-note`} />
    </label>
    <p className="small muted pb-note" id={`${id}-note`}>{text.length}/{MAX_ANSWER_TEXT} · Demo: use fictional names only.</p>
  </>
}
