// STUB — replaced by W3 at integration. W4 adds the route /handoff/:roleId (src/App.tsx) before W3's role page lands; this file
// only renders the page head so the route, the navigation highlight and the word count can be checked. At integration keep W3's
// RolePage.tsx and drop this one.
import { PageHead } from "../../components/Page"
import { useStore } from "../../data/store"

/** One role's handover page (docs/feedback-fix/HANDOFF_FIVE_STEP_CONTRACT.md §5). Stub: the heading only. */
export default function HandoverRolePage({ roleId }: { roleId: string }) {
  const { state } = useStore()
  const role = state.roles.find(r => r.id === roleId)
  return <PageHead path="/handoff" title={role ? `${role.displayName} handover` : "Handover"} />
}
