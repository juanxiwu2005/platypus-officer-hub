import type { Phase, RoleFunction, StepCond, StepTemplate, WorkflowMilestoneGraph } from "../../data/types"
import type { BuilderSnapshot } from "../../components/workflowBuilder/model"
import { EVENT_DAY_GROUP_ID } from "../../engine/deadlineGroups"
import { WORKFLOW_DAY_ONE, WORKFLOW_DONE, WORKFLOW_START } from "../../engine/workflowMilestones"

/**
 * A FICTIONAL adaptive workflow for view tests (43 tasks, four teams, seven deadline groups). Nothing here is real club data.
 * Shape on purpose: Operations is front-loaded (11 tasks at T−60), Finance is spread over every group before the event,
 * Marketing works only in the last two weeks, Administration only after the event. T−45 is a user-made empty group and
 * T0 is empty too. Finance's T−7 tasks are all conditional; two tasks are school (ASU-like) deadlines.
 * One date conflict: "Book the stage crew" (T−30) waits for "Approve the poster" (T−14).
 */
export const FIXTURE_TEAMS = [
  { id: "team-ops", name: "Operations" },
  { id: "team-finance", name: "Finance" },
  { id: "team-marketing", name: "Marketing" },
  { id: "team-admin", name: "Administration" },
]

export const FIXTURE_GROUPS: { id: string; offsetDays: number }[] = [
  { id: "group-60", offsetDays: -60 },
  { id: "group-45", offsetDays: -45 },
  { id: "group-30", offsetDays: -30 },
  { id: "group-14", offsetDays: -14 },
  { id: "group-7", offsetDays: -7 },
  { id: EVENT_DAY_GROUP_ID, offsetDays: 0 },
  { id: "group-plus-7", offsetDays: 7 },
]

interface Row { key: string; title: string; team: string; offset: number; fn?: RoleFunction; phase?: Phase; dependsOn?: string[]; cond?: StepCond; asu?: boolean }

const ops = (key: string, title: string, offset: number, extra: Partial<Row> = {}): Row => ({ key, title, team: "team-ops", offset, fn: "programs", ...extra })
const fin = (key: string, title: string, offset: number, extra: Partial<Row> = {}): Row => ({ key, title, team: "team-finance", offset, fn: "finance", phase: "money", ...extra })
const mkt = (key: string, title: string, offset: number, extra: Partial<Row> = {}): Row => ({ key, title, team: "team-marketing", offset, fn: "marketing", phase: "marketing", ...extra })
const adm = (key: string, title: string, extra: Partial<Row> = {}): Row => ({ key, title, team: "team-admin", offset: 7, fn: "secretary", phase: "close", ...extra })

const rows: Row[] = [
  // Operations: 11 tasks at T−60, 6 at T−30 (one a school deadline), 2 at T−14.
  ops("ops-venue", "Shortlist venues", -60), ops("ops-date", "Hold two dates", -60), ops("ops-scope", "Write the event scope", -60),
  ops("ops-capacity", "Estimate capacity", -60), ops("ops-layout", "Sketch the room layout", -60), ops("ops-access", "Check step-free access", -60),
  ops("ops-power", "List power needs", -60), ops("ops-volunteers", "Draft volunteer roles", -60), ops("ops-risk", "Start the risk list", -60),
  ops("ops-supplier", "Ask two suppliers for quotes", -60), ops("ops-transport", "Map transport options", -60),
  ops("ops-book", "Book the venue", -30, { dependsOn: ["ops-venue", "fin-deposit"] }),
  ops("ops-crew", "Book the stage crew", -30, { dependsOn: ["mkt-poster"] }),
  ops("ops-roster", "Fill the volunteer roster", -30, { dependsOn: ["ops-volunteers"] }),
  ops("ops-catering", "Choose catering", -30, { cond: "food" }),
  ops("ops-signage", "Order signage", -30),
  ops("ops-reservation", "Submit the room reservation form", -25, { asu: true }),
  ops("ops-runsheet", "Write the run sheet", -14, { dependsOn: ["ops-roster"] }),
  ops("ops-briefing", "Brief the volunteers", -14),
  // Finance: every group before the event, never after.
  fin("fin-budget", "Draft the budget", -60), fin("fin-sponsors", "List sponsor prospects", -60),
  fin("fin-deposit", "Pay the venue deposit", -30, { dependsOn: ["fin-budget"] }), fin("fin-quotes", "Compare supplier quotes", -30, { dependsOn: ["ops-supplier"] }), fin("fin-grant", "Apply for a small grant", -30),
  fin("fin-invoice", "Request supplier invoices", -14), fin("fin-float", "Prepare the cash float", -14), fin("fin-funding", "Confirm student funding", -10, { asu: true }),
  fin("fin-food", "Approve the food spend", -7, { cond: "food" }), fin("fin-speaker", "Pay the speaker fee", -7, { cond: "speaker" }),
  // Marketing: the last two weeks only.
  mkt("mkt-poster", "Approve the poster", -14), mkt("mkt-copy", "Write the event copy", -14), mkt("mkt-photos", "Pick cover photos", -14),
  mkt("mkt-page", "Publish the event page", -14, { dependsOn: ["ops-book"] }), mkt("mkt-list", "Build the mailing list", -14),
  mkt("mkt-email", "Send the invitation email", -7, { dependsOn: ["mkt-page", "mkt-list"] }), mkt("mkt-social", "Schedule social posts", -7, { dependsOn: ["mkt-poster"] }),
  mkt("mkt-print", "Print flyers", -7, { dependsOn: ["mkt-poster"] }), mkt("mkt-reminder", "Send the reminder", -7), mkt("mkt-press", "Contact campus press", -7, { cond: "large" }),
  // Administration: after the event only.
  adm("adm-thanks", "Send thank-you notes", { dependsOn: ["mkt-email"] }), adm("adm-receipts", "File receipts", { dependsOn: ["fin-invoice"] }),
  adm("adm-report", "Write the event report", { dependsOn: ["ops-runsheet"] }), adm("adm-archive", "Archive the photos"),
]

function toStep(row: Row): StepTemplate {
  return {
    key: row.key, title: row.title, fn: row.fn ?? "programs", phase: row.phase ?? "prepare", estDays: 1, tier: "light",
    dependsOn: row.dependsOn ?? [], why: "Fictional test task", source: "Fictional adaptive workflow fixture",
    ...(row.cond ? { cond: row.cond } : {}),
    ...(row.asu ? { ruleIds: ["fictional-school-rule"], anchor: { kind: "rule" as const, ruleId: "fictional-school-rule", days: -row.offset, unit: "calendar" as const } } : {}),
  }
}

/** A fresh copy each call, so a test can never change another test's data. */
export function adaptiveWorkflowFixture(): BuilderSnapshot {
  const steps = rows.map(toStep)
  const stepTeams = Object.fromEntries(rows.map(row => [row.key, row.team]))
  const graph: WorkflowMilestoneGraph = {
    version: 1, start: { title: "Start", details: "" }, done: { title: "Done", details: "" },
    eventDays: [{ id: WORKFLOW_DAY_ONE, title: "Event day", offsetDays: 0, details: "" }],
    spine: [WORKFLOW_START, WORKFLOW_DAY_ONE, WORKFLOW_DONE],
    teamBranches: FIXTURE_TEAMS.map((team, index) => {
      const after = team.id === "team-admin"
      return { id: `route-${index + 1}`, teamId: team.id, fromId: after ? WORKFLOW_DAY_ONE : WORKFLOW_START, toId: after ? WORKFLOW_DONE : WORKFLOW_DAY_ONE, stepIds: rows.filter(row => row.team === team.id).map(row => row.key) }
    }),
    taskAnchors: Object.fromEntries(rows.map(row => [row.key, { eventDayId: WORKFLOW_DAY_ONE, offsetDays: row.offset, unit: "calendar" as const }])),
    deadlineGroups: FIXTURE_GROUPS.map(group => ({ ...group })),
    routeDependencies: false,
  }
  return { steps, stepTeams, milestoneGraph: graph }
}

export const FIXTURE_TEMPLATE_NAME = "Spring showcase (fictional)"
