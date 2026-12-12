import { useStore } from "../data/store"
export function Feedback({ id, text }: { id: string; text: string }) {
  const {state,dispatch}=useStore()
  const sent=state.feedback.some(f=>f.outputId===id && f.reportedBy===state.viewerId)
  // After a report the person sees thanks (Juanxi 2026-12-12); the report goes to the club's review list and the admin's.
  return sent
    ? <span className="small muted" role="status" data-testid="feedback-thanks">Thank you, this was sent for review.</span>
    : <button className="btn small" onClick={()=>dispatch({type:"reportOutput",outputId:id,text})}>This is wrong</button>
}
