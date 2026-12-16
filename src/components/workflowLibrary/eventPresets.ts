import type { DemoState, EventDayCount, StepTemplate, WorkflowTemplateDraft } from "../../data/types"
import { presetKeyFor, presetWorkflowStepTeams } from "../../data/workflowTeamDefaults"
import { adoptDeadlineGroups } from "../../engine/deadlineGroups"
import { EVENT_STEPS } from "../../engine/playbooks"
import { createWorkflowMilestoneGraph } from "../../engine/workflowMilestones"
import { isAsuStep } from "../../engine/workflowPolicy"

type ScheduledStep = readonly [key: string, dueDays: number]
type Preset = {
  name: string
  description: string
  days: EventDayCount
  groups: readonly number[]
  shared: readonly ScheduledStep[]
  own: readonly StepTemplate[]
}

const ticketCondition = { id: "paid-registration", label: "Will attendees pay or buy tickets?" }
const task = (
  key: string, title: string, fn: StepTemplate["fn"], phase: StepTemplate["phase"], dueDays: number,
  why: string, dependsOn: string[] = [], condition?: string,
): StepTemplate => ({
  key, title, fn, phase, tier: "light", estDays: 1, timing: { startDays: dueDays + 1, dueDays },
  custom: true, teamDefaultOwner: true, startPolicy: "effort", dependsOn, why, source: "Platypus event template",
  ...(condition ? { stepKind: "situation", customCond: condition } : {}),
})
const paidRegistration = (days: number) => task("paid-registration", "Confirm ticket and payment approval", "finance", "money", days,
  "Confirm the approved sales, refund and funds-handling process before asking anyone to pay.", [], ticketCondition.id)

const simpleClose: ScheduledStep[] = [["headcount", 0], ["feedback", -2], ["documentation", -7]]
const funded: ScheduledStep[] = [["budget", 60], ["foodCompliance", 55], ["quotes", 49], ["budgetRequest", 42], ["budgetApproval", 28],
  ["purchaseRequest", 21], ["purchaseApproval", 14], ["orderPlaced", 7], ["invoice", -7], ["attendance", -7], ["spending", -7], ["financeRecord", -14]]

export const eventPresets = [
  {
    name: "Social or general meeting",
    description: "For routine meetings, game nights and member socials. Check campus registration requirements before confirming the date.",
    days: 1, groups: [-30, -21, -14, -7, 0, 2, 7],
    shared: [["plan", 21], ["venuechoice", 21], ["venue", 14], ["advisor", 14], ["access", 7],
      ["rsvp", 7], ["content", 7], ["reminder", 2], ["finalcheck", 1], ["checkin", 0], ...simpleClose, ["postmarketing", -2]],
    own: [
      task("meeting-registration", "Check event registration requirements", "programs", "plan", 30, "Confirm whether registration or approvals apply to this gathering before announcing it."),
      task("meeting-agenda", "Write a short agenda", "programs", "prepare", 7, "List announcements, the activity, and what members should do next.", ["plan"]),
      task("meeting-host", "Confirm host and materials", "programs", "prepare", 2, "Confirm who will welcome attendees and bring or test the activity materials.", ["meeting-agenda"]),
      paidRegistration(14),
    ],
  },
  {
    name: "Showcase or gala",
    description: "For cultural nights, awards and showcases with performers, a production schedule and an audience.",
    days: 1, groups: [-90, -60, -30, -14, -7, 0, 7, 14],
    shared: [["plan", 90], ["backup", 60], ["venuechoice", 60], ["registry", 30], ["venue", 30], ["advisor", 42],
      ["access", 14], ["security", 30], ["eams", 30], ["permit", 30], ["moderator", 30], ["rsvp", 14], ["content", 14],
      ["reminder", 7], ["finalcheck", 1], ["checkin", 0], ...funded, ...simpleClose, ["postmarketing", -7], ["photoBackup", -7]],
    own: [
      task("showcase-performers", "Confirm performers and production leads", "programs", "prepare", 42, "Confirm participants, timing, technical needs and release terms.", ["plan"]),
      task("showcase-run-of-show", "Write the run of show", "programs", "prepare", 14, "List setup, sound check, performances, intermission and teardown.", ["showcase-performers"]),
      task("showcase-rehearsal", "Run the technical rehearsal", "programs", "run", 7, "Check sound, projection, entrances and the crew's handoff cues.", ["showcase-run-of-show"]),
      paidRegistration(42),
    ],
  },
  {
    name: "Competition or hackathon",
    description: "For a one- to three-day challenge with team formation, mentoring, submissions, judging and awards.",
    days: 2, groups: [-60, -42, -30, -14, -7, 0, 7, 14],
    shared: [["plan", 60], ["backup", 42], ["venuechoice", 42], ["registry", 30], ["venue", 30], ["advisor", 30],
      ["access", 14], ["rsvp", 14], ["content", 14], ["reminder", 7], ["finalcheck", 1], ["checkin", 0],
      ...funded, ...simpleClose, ["postmarketing", -7]],
    own: [
      task("competition-format", "Publish the rules and judging rubric", "programs", "prepare", 30, "Define eligibility, team size, submission rules and scoring.", ["plan"]),
      task("competition-judges", "Confirm mentors and judges", "programs", "prepare", 14, "Confirm availability, scoring assignments and any conflicts.", ["competition-format"]),
      task("competition-intake", "Test check-in and submissions", "programs", "run", 7, "Test team registration, submission deadlines, judging access and fallback links.", ["competition-format"]),
      task("competition-room", "Test the workspaces and presentation setup", "programs", "run", 7, "Check power, Wi-Fi, mentor spaces, projection and capacity.", ["venue"]),
      paidRegistration(42),
    ],
  },
  {
    name: "Trip, retreat or conference travel",
    description: "For off-campus travel and multi-day programs. Confirm the applicable travel and safety procedures with the advisor.",
    days: 2, groups: [-60, -42, -30, -14, -7, 0, 7, 14],
    shared: [["plan", 60], ["backup", 42], ["advisor", 42], ["access", 30], ["security", 30], ["eams", 30], ["permit", 30],
      ["reminder", 7], ["finalcheck", 1], ["checkin", 0], ...funded, ...simpleClose],
    own: [
      task("travel-approval", "Confirm club travel and reporting steps", "president", "prepare", 42, "Check registration, advisor approval, insurance and any applicable reporting steps.", ["plan"]),
      task("travel-transport", "Confirm transport and lodging", "programs", "prepare", 30, "Document the itinerary, operators, pickup times, lodging and change terms.", ["travel-approval"]),
      task("travel-roster", "Confirm travelers and emergency contacts", "programs", "prepare", 14, "Keep emergency details in the club's approved restricted process.", ["travel-transport"]),
      task("travel-briefing", "Send the itinerary and safety briefing", "programs", "run", 7, "Share the departure time, check-in plan, emergency procedure and accessible alternatives.", ["travel-roster"]),
    ],
  },
] as const satisfies readonly Preset[]

export function eventPresetDraft(state: DemoState, id: string, preset: Preset): WorkflowTemplateDraft | null {
  const keys = new Set([...preset.shared.map(([key]) => key), ...preset.own.map(step => step.key)])
  const steps: StepTemplate[] = [...preset.shared.flatMap(([key, dueDays]) => {
    const base = EVENT_STEPS.find(step => step.key === key)
    if (!base) return []
    return [{
      ...base, ownerRoleId: null, teamDefaultOwner: true as const,
      dependsOn: base.dependsOn?.filter(parent => keys.has(parent)),
      timing: { startDays: dueDays + base.estDays, dueDays },
      ...(isAsuStep(base) ? {} : { anchor: undefined }),
    }]
  }), ...structuredClone(preset.own)]
  const teamIds = new Set(state.org.workflowTeams?.map(team => team.id) ?? [])
  const stepTeams = presetWorkflowStepTeams(state, steps)
  for (const step of steps) {
    if (stepTeams[step.key]) continue
    const key = presetKeyFor(step.fn)
    const team = key && state.org.workflowPresetTeamIds?.[key]
    if (!team || !teamIds.has(team)) return null
    stepTeams[step.key] = team
  }
  const initial = { ...createWorkflowMilestoneGraph(steps, stepTeams, preset.days), routeDependencies: false as const }
  const { graph } = adoptDeadlineGroups(steps, initial, preset.groups)
  return {
    name: preset.name, description: preset.description, kind: "custom", teamExecution: "dependencies", baseVersion: 0,
    steps, teamMap: { version: 1, workflowId: id, stepTeams }, milestoneGraph: graph,
    ...(steps.some(step => step.customCond === ticketCondition.id) ? { customConditions: [ticketCondition] } : {}),
  }
}
