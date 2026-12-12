import type { DemoState, Event, Node } from "./types"
import { officers } from "./permissions"
import { eligibleEventTeamLeads, teamTaskOwner } from "./teamTaskOwner"
import { holdsSeat } from "./seats"

/**
 * Team leads for an event (Juanxi 2026-11-28, option A). When an event is created, each organization team that has work in
 * the event gets one lead for this event. Workflow tasks that use the team default prefer their staffed event lead.
 * Leads are chosen only by someone who may create events. A lead can reassign their team's open tasks to people on that team.
 * Every team's lead is a dropdown (Juanxi 2026-12-02): the team's members come first, and any other current officer can be
 * picked too, so a team with one member or none still offers a choice. Saved workflows offer every named, non-advisor officer,
 * including one who has not finished their welcome yet (Juanxi 2026-12-11); only an officer who holds their seat is the default.
 */

/** Current officers on an organization team, through the roles mapped to it in Settings → Roles & teams, in role order. */
export function teamMembers(s: DemoState, teamId: string): string[] {
  const current = new Set(officers(s).map(person => person.id))
  const ids = s.roles.filter(role => s.org.workflowRoleTeams?.[role.id] === teamId && role.holderId && current.has(role.holderId)).map(role => role.holderId!)
  return [...new Set(ids)]
}

export interface TeamLeadChoice { teamId: string; name: string; steps: number; members: string[]; others: string[]; defaultLeadId: string | null }

/** Whom this team's lead can be: a member of the team or any other current officer. */
const canLeadTeam = (choice: TeamLeadChoice, personId: string) => choice.members.includes(personId) || choice.others.includes(personId)

/**
 * The teams of a new event's tasks, with their members and the default lead: the officer of the team's lead role (People & teams),
 * else the first eligible staffed role in team order. A team without an eligible officer has no default lead.
 * A saved workflow offers only the officers its resolver can assign to. Earlier events without a snapshot keep their legacy options.
 */
export function teamLeadChoices(s: DemoState, nodes: Node[]): TeamLeadChoice[] {
  const teams = s.org.workflowTeams ?? []
  const current = nodes.some(node => node.workflowSource) ? eligibleEventTeamLeads(s) : officers(s).map(person => person.id)
  const eligible = new Set(current)
  return teams.flatMap(team => {
    const work = nodes.filter(node => node.teamId === team.id)
    if (!work.length) return []
    const members = teamMembers(s, team.id).filter(id => eligible.has(id))
    const defaultLeadId = teamTaskOwner(s, team.id).role?.holderId ?? null
    return [{ teamId: team.id, name: team.name, steps: work.length, members, others: current.filter(id => !members.includes(id)), defaultLeadId }]
  })
}

/** Why these leads cannot be used for these tasks; null when every lead is a current officer. */
export function teamLeadsError(s: DemoState, nodes: Node[], leads: Record<string, string> | undefined): string | null {
  if (leads === undefined) return null
  if (typeof leads !== "object" || leads === null || Array.isArray(leads)) return "Choose a lead for each team."
  const choices = teamLeadChoices(s, nodes)
  for (const [teamId, personId] of Object.entries(leads)) {
    const choice = choices.find(item => item.teamId === teamId)
    if (!choice) return "A team lead was chosen for a team with no tasks in this event."
    if (!canLeadTeam(choice, personId)) return `Choose a current officer to lead the ${choice.name} team.`
  }
  return null
}

/**
 * Each event gets its chosen or default team lead. Saved-workflow tasks follow that lead only when authored to use the team default.
 * Legacy executions without a workflow snapshot keep their original team-lead workflow.
 */
export function withTeamLeads(s: DemoState, event: Event, nodes: Node[], chosen: Record<string, string> | undefined): { event: Event; nodes: Node[] } {
  const leads: Record<string, string> = {}
  for (const choice of teamLeadChoices(s, nodes)) {
    const pick = chosen?.[choice.teamId]
    const lead = pick && canLeadTeam(choice, pick) ? pick : choice.defaultLeadId
    if (lead) leads[choice.teamId] = lead
  }
  if (!Object.keys(leads).length) return { event, nodes }
  const dynamic = event.workflowRun && new Set(event.workflowRun.snapshot.steps.filter(step => step.teamDefaultOwner).map(step => step.key))
  return {
    event: { ...event, teamLeads: leads },
    nodes: nodes.map(node => {
      if (dynamic && (!node.stepKey || !dynamic.has(node.stepKey))) return node
      const lead = dynamic ? teamTaskOwner(s, node.teamId, node.teamId ? leads[node.teamId] : undefined).role?.holderId
        : node.teamId ? leads[node.teamId] : undefined
      if (!lead || node.ownerId === lead) return node
      // A lead who has not joined yet is named, but the tasks wait in Not claimed until they accept them (§11.5).
      return holdsSeat(s, lead) ? { ...node, ownerId: lead, status: "accepted" as const, acceptedOn: s.today, assignedOn: s.today } : { ...node, ownerId: lead, status: "unclaimed" as const, acceptedOn: null, assignedOn: s.today }
    }),
  }
}

/** The lead of this task's team in its event, if any. */
export function teamLeadOf(s: DemoState, node: Node): string | undefined {
  if (!node.eventId || !node.teamId) return undefined
  const event = s.events.find(item => item.id === node.eventId)
  const lead = event?.teamLeads?.[node.teamId]
  if (lead && event?.workflowRun && !eligibleEventTeamLeads(s).includes(lead)) return undefined
  return lead
}

/** Why the viewer cannot give this task to this person as its team lead; null when they can. */
export function assignTeamTaskError(s: DemoState, nodeId: string, ownerId: string): string | null {
  const node = s.nodes.find(item => item.id === nodeId)
  if (!node) return "This task is no longer in the plan."
  if (teamLeadOf(s, node) !== s.viewerId) return "Only this team's lead for the event can hand out its tasks."
  if (node.status === "done") return "This task is done."
  if (node.ownerId === ownerId) return "This task is already theirs."
  if (!teamMembers(s, node.teamId!).includes(ownerId)) return "Choose someone on this team."
  return null
}
