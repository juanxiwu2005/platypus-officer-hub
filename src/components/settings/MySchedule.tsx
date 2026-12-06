import { Link } from "react-router-dom"
import { useStore, useViewer } from "../../data/store"
import { personalBuffer } from "../../engine/schedule"
import { Info } from "../ui"
import { ExtraDaysFields, type MyFields } from "./MyPreferencesForm"

export function MySchedule({ value, set, editable, showBuffer }: {
  value: MyFields; set: (patch: Partial<MyFields>) => void; editable: boolean; showBuffer: boolean
}) {
  const { state } = useStore()
  const { person } = useViewer()
  const bufferDays = personalBuffer(state, person).days
  return <fieldset className="my-group form-stack" disabled={!editable} aria-label="Schedule">
    <h3>Schedule</h3>
    {showBuffer && <div className="form-stack tight" data-testid="my-extra-days">
      <h4>Extra days <Info label="About extra days">Private planning time added before your own tasks. Only you see it; it never counts against you.</Info></h4>
      <ExtraDaysFields value={value} set={set} />
      <p className="small" data-testid="my-buffer">Private: {bufferDays} extra {bufferDays === 1 ? "day" : "days"}.</p>
    </div>}
    <p className="small">Free weekly times: <Link to="/team" data-testid="my-free-times">set them in Team › Meeting time</Link></p>
  </fieldset>
}
