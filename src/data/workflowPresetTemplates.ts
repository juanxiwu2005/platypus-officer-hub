import type { DemoState, EventDayCount, RoleFunction, StepCond, StepTemplate, WorkflowMilestoneGraph, WorkflowPresetTeam, WorkflowTemplate, WorkflowTemplateContent } from "./types"
import { EVENT_STEPS } from "../engine/playbooks"
import { createWorkflowMilestoneGraph } from "../engine/workflowMilestones"
import { anchorForDeadline, deadlineBinding, EVENT_DAY_GROUP_ID, WORKFLOW_DAY_IDS } from "../engine/deadlineCalendar"
import { WORKFLOW_PRESET_TEAMS } from "./workflowTeamDefaults"
import { registerPresetWorkflowTemplates } from "./workflowTemplates"

/**
 * Preset event workflows offered to every club next to the standard "General event" (approved by Juanxi 2026-12-12).
 * Four archetypes from research on ASU club events: a light social or general meeting,
 * a showcase or gala, a competition or hackathon, and a trip, retreat or conference travel. Together with General event they
 * cover most club events. Fundraising is a template question ("collects money"), not its own template.
 *
 * Data only: each template is an ordinary custom workflow built with the existing milestone and deadline-group helpers.
 * Teams follow the club's preset team slots; every task is owned by its team's default owner (the team lead), never by a
 * fixed role (Juanxi, 2026-12-12). School rule IDs in `source` (like R004-039) come from the ASU rules review
 * (asu-rules-review/rules.json); `ruleIds` only use the rule engine's own rules, so only the three tasks with a school
 * deadline are school-required.
 */

export const PRESET_WORKFLOW_SAVED_ON = "2026-12-12"

/** Due: days before Day 1 (negative), days after the last event day (positive), an event day, or the rule engine's date. */
type Due = number | "day" | "lastDay" | "rule"
interface PresetTask {
  key: string
  title: string
  team: WorkflowPresetTeam
  fn: RoleFunction
  due: Due
  cond?: StepCond
  /** One of the template's own questions. */
  ask?: string
  why: string
  source?: string
  /** Standard step whose school anchor and rule this task reuses (due "rule"). */
  ruleStep?: "registry" | "foodCompliance" | "purchaseRequest"
  estDays?: number
  tier?: StepTemplate["tier"]
}
interface PresetDefinition {
  id: string
  name: string
  description: string
  days: EventDayCount
  /** Deadline groups besides the event days: negative before Day 1, positive after the last day. */
  groups: number[]
  questions?: { id: string; label: string }[]
  tasks: PresetTask[]
}

const SHARED = {
  registry: { key: "registry", title: "Register the event", team: "operations", fn: "programs", due: "rule", ruleStep: "registry", why: "Submit the event in the ASU Event Registry. Registering 30 days ahead leaves time for follow-up questions.", source: "R01" },
  ritm: { key: "ritm", title: "Add the RITM number to the room request", team: "operations", fn: "programs", due: -14, why: "Add the Event Registry RITM number to the room request, or the space can be cancelled with a fee.", source: "R04" },
  foodPermit: { key: "foodPermit", title: "Get the food permit", team: "finance", fn: "finance", due: "rule", ruleStep: "foodCompliance", cond: "externalFood", why: "Outside food needs a Food Exception Request with the vendor's insurance.", source: "R06" },
  purchase: { key: "purchase", title: "Submit the purchase request", team: "finance", fn: "finance", due: "rule", ruleStep: "purchaseRequest", cond: "funding", why: "Route USG-funded food and services through the purchase process.", source: "R09 · R11" },
  reminder: { key: "reminder", title: "Send the event reminder", team: "marketing", fn: "marketing", due: -2, why: "Remind members of the time, place and anything to bring." },
  finalCheck: { key: "finalCheck", title: "Run the final check", team: "leadership", fn: "president", due: -2, why: "Confirm room, food, people and materials are ready." },
  feedback: { key: "feedback", title: "Collect feedback", team: "leadership", fn: "vice_president", due: 7, why: "Ask attendees and officers what to keep and what to change." },
  thanks: { key: "thanks", title: "Send thank-you notes", team: "operations", fn: "secretary", due: 7, why: "Thank guests, partners and volunteers." },
  recap: { key: "recap", title: "Post an event recap", team: "marketing", fn: "marketing", due: 7, why: "Share photos and highlights with members and followers." },
  money: { key: "money", title: "Record income and spending", team: "finance", fn: "finance", due: 14, why: "Match receipts, invoices and income to the budget." },
  records: { key: "records", title: "Save event records", team: "operations", fn: "secretary", due: 14, why: "Keep the plan, attendance and contacts for the next officers." },
} satisfies Record<string, PresetTask>

const at = (task: PresetTask, due: Due, extra: Partial<PresetTask> = {}): PresetTask => ({ ...task, due, ...extra })

export const PRESET_WORKFLOW_DEFINITIONS: readonly PresetDefinition[] = [
  {
    id: "preset-social",
    name: "Social or general meeting (ASU detailed)",
    description: "Light workflow for general body meetings, socials, game nights, study sessions and tabling. Most weekly meetings with no food or funding show only the core tasks.",
    days: 1,
    groups: [-21, -14, -7, -2, 3],
    questions: [{ id: "collects-money", label: "Collects money or sells items" }],
    tasks: [
      { key: "date", title: "Pick the date and format", team: "operations", fn: "programs", due: -21, why: "Choose the date, time and type of meeting. Events are not allowed during finals week.", source: "R13 · R064-018" },
      { key: "room", title: "Book the room", team: "operations", fn: "programs", due: -21, why: "Reserve the room in Mazevo at least 16 days ahead. Only three officers can book. Regular classrooms do not allow food.", source: "R03 · R004-098" },
      SHARED.registry,
      SHARED.ritm,
      { key: "dining", title: "Order food from Sun Devil Dining", team: "finance", fn: "finance", due: -14, cond: "food", why: "Student union spaces use Sun Devil Dining. Homemade food is not allowed.", source: "R05 · R08" },
      SHARED.foodPermit,
      SHARED.purchase,
      { key: "agenda", title: "Write the agenda", team: "leadership", fn: "vice_president", due: -7, why: "A common order: welcome, officer reports, announcements, activity, close." },
      { key: "activity", title: "Plan the activity", team: "operations", fn: "programs", due: -7, why: "Prepare the game, icebreaker or study task." },
      { key: "doorPrize", title: "Plan a free door prize", team: "operations", fn: "programs", due: -7, cond: "prize", why: "Paid raffles are not allowed. A free drawing where everyone has the same chance is fine.", source: "R15 · R004-154" },
      { key: "sales", title: "Set up sales or donations", team: "finance", fn: "finance", due: -7, ask: "collects-money", why: "Get sales approved first, keep a member at the table with a banner, and deposit the money in the club's own account.", source: "R004-145 · R004-147 · R004-135" },
      { key: "announce", title: "Post the announcement", team: "marketing", fn: "marketing", due: -7, why: "Name the club on every flyer and post, without implying ASU endorsement.", source: "R004-112 · R004-111" },
      SHARED.reminder,
      SHARED.finalCheck,
      { key: "attendance", title: "Take attendance", team: "operations", fn: "secretary", due: "day", why: "The sign-in sheet is also needed for USG and meal reimbursements.", source: "R12" },
      { key: "notes", title: "Write meeting notes", team: "operations", fn: "secretary", due: 3, why: "Record decisions and action items." },
      at(SHARED.recap, 3),
      { key: "invoices", title: "Collect invoices", team: "finance", fn: "finance", due: 3, cond: "funding", why: "Invoices are addressed to ASU. USG purchases are capped at $999.", source: "R11" },
    ],
  },
  {
    id: "preset-showcase",
    name: "Showcase or gala (ASU detailed)",
    description: "For cultural nights, talent shows, festivals and year-end banquets or award nights. Starts 90 days out; the hard parts are the venue, performers, sound and tickets.",
    days: 1,
    groups: [-90, -60, -30, -14, -7, -1, 14],
    questions: [{ id: "sells-tickets", label: "Sells tickets or collects money" }],
    tasks: [
      { key: "concept", title: "Set the concept, date and co-hosts", team: "leadership", fn: "president", due: -90, why: "With co-hosts, one club is the lead host and pays. Events are not allowed during finals week.", source: "R014-007 · R13" },
      { key: "venue", title: "Book the venue", team: "operations", fn: "programs", due: -90, why: "Book large venues early, at least 16 days ahead. Some large-event permits take 60 to 90 days.", source: "R03 · R010-004" },
      { key: "approve", title: "Approve the event plan and budget", team: "leadership", fn: "president", due: -60, why: "Officers agree on the plan and the spending limit." },
      { key: "budget", title: "Build the budget", team: "finance", fn: "finance", due: -60, why: "List venue, tech, food, decor and printing costs." },
      { key: "performers", title: "Recruit performers and acts", team: "operations", fn: "programs", due: -60, cond: "speaker", why: "Students do not sign contracts. USG-funded performers need an SAP 14 business days ahead, and performers need insurance or a waiver.", source: "R14 · R10 · R037-103" },
      { key: "brand", title: "Set the theme and brand", team: "marketing", fn: "marketing", due: -60, why: "Name the club on every promotional item.", source: "R004-112" },
      { key: "auditions", title: "Collect act details and run auditions", team: "operations", fn: "programs", due: -30, cond: "speaker", why: "Gather each act's length, music and stage needs." },
      { key: "funding", title: "Submit the funding request", team: "finance", fn: "finance", due: -30, cond: "funding", why: "Apply for USG event funding at least 4 weeks ahead, before the semester's last deadline.", source: "R037-017 · R037-110 · R037-114" },
      { key: "tickets", title: "Set up ticket sales", team: "finance", fn: "finance", due: -30, ask: "sells-tickets", why: "Student union venues allow presales only, with no sales at the door. Charging admission adds venue fees, a USG-funded event needs a free way in, and income goes to the club's account.", source: "R015-074 · R013-018 · R038-048 · R004-135" },
      { key: "rsvp", title: "Open tickets or RSVPs", team: "marketing", fn: "marketing", due: -30, why: "Open the ticket or RSVP page and share it." },
      { key: "outdoorSound", title: "Plan outdoor sound and setup", team: "operations", fn: "programs", due: -30, cond: "outdoor", why: "Amplified sound is limited to set hours and 75 decibels at 30 feet.", source: "R012-012 · R012-013" },
      { key: "security", title: "Plan security", team: "operations", fn: "programs", due: -30, cond: "safety", why: "Identify security and elevated-risk needs early.", source: "RISK-01" },
      { key: "access", title: "Check accessibility", team: "operations", fn: "programs", due: -30, cond: "access", why: "Confirm accommodations, an accessible route and seating.", source: "VENUE-03" },
      SHARED.registry,
      SHARED.ritm,
      SHARED.foodPermit,
      { key: "catering", title: "Order catering from Sun Devil Dining", team: "finance", fn: "finance", due: -14, cond: "food", why: "Student union venues use Sun Devil Dining.", source: "R05" },
      SHARED.purchase,
      { key: "runOfShow", title: "Write the run-of-show", team: "operations", fn: "programs", due: -14, why: "Host script, act order, each act's length and changeover time." },
      { key: "tech", title: "Book sound, lights and stage tech", team: "operations", fn: "programs", due: -14, why: "Band or DJ sound must come from an ASU department or a third party. Final venue details are due 7 business days ahead.", source: "R015-008 · R015-047" },
      { key: "rights", title: "Clear music and film rights", team: "operations", fn: "programs", due: -14, cond: "media", why: "ASU holds blanket music licenses but needs the set list. Showing a film needs screening rights.", source: "R020-002 · R020-008 · R004-084" },
      { key: "advisor", title: "Brief the advisor", team: "leadership", fn: "president", due: -14, why: "The advisor must attend when performers, vendors or partners take part.", source: "R004-039" },
      { key: "universityRep", title: "Arrange the university representative", team: "leadership", fn: "president", due: -14, cond: "large", why: "Public events or events over 250 people need a university representative present throughout.", source: "R02 · R011-007" },
      { key: "content", title: "Share content", team: "marketing", fn: "marketing", due: -14, why: "Post performer spotlights and countdowns." },
      { key: "volunteers", title: "Recruit volunteers and assign roles", team: "operations", fn: "membership", due: -7, why: "Give the host, door, backstage and music each an owner." },
      { key: "program", title: "Print the program", team: "marketing", fn: "marketing", due: -7, why: "The program is also the set list for music license reporting.", source: "R020-008" },
      { key: "rehearsal", title: "Hold the rehearsal", team: "operations", fn: "programs", due: -1, why: "Run every act in order with sound and lights." },
      at(SHARED.reminder, -1),
      at(SHARED.finalCheck, -1),
      { key: "checkIn", title: "Prepare check-in forms", team: "operations", fn: "programs", due: "day", why: "Track tickets and attendance at the door." },
      { key: "photos", title: "Take photos and video", team: "marketing", fn: "marketing", due: "day", why: "Capture acts and crowd for the recap and next year." },
      at(SHARED.thanks, 14, { why: "Thank performers, co-hosts and volunteers." }),
      at(SHARED.feedback, 14),
      at(SHARED.recap, 14),
      at(SHARED.money, 14, { cond: "funding", why: "Reconcile ticket income and spending." }),
      { key: "records", title: "Save records and rebook next year", team: "operations", fn: "secretary", due: 14, why: "Hand the files to next year's officers and book next year's venue early." },
    ],
  },
  {
    id: "preset-competition",
    name: "Competition or hackathon (ASU detailed)",
    description: "For hackathons, case competitions, pitch contests and charity tournaments. Starts 90 days out and usually runs two days; the hard parts are registration, judges and mentors, how prizes are described, and no overnight stays on campus.",
    days: 2,
    groups: [-90, -60, -30, -14, -2, 7, 14],
    questions: [{ id: "under-18", label: "Participants under 18" }],
    tasks: [
      { key: "format", title: "Set the format, tracks and eligibility", team: "leadership", fn: "president", due: -90, why: "Decide team size, tracks and who can enter." },
      { key: "venue", title: "Book the venue for every event day", team: "operations", fn: "programs", due: -90, why: "Book at least 16 days ahead. Staying on campus from 11 pm to 5 am needs special permission.", source: "R03 · R012-018 · R012-019" },
      { key: "budget", title: "Build the budget", team: "finance", fn: "finance", due: -60, why: "List venue, food, prizes, swag and tools." },
      { key: "sponsors", title: "Recruit sponsors", team: "marketing", fn: "outreach", due: -60, cond: "partner", why: "Students do not sign sponsor contracts, and sponsor logos must not imply ASU endorsement.", source: "R14 · R004-111" },
      { key: "registration", title: "Announce and open registration", team: "marketing", fn: "marketing", due: -60, why: "Open the sign-up form with rules, dates and eligibility." },
      { key: "judges", title: "Recruit judges and mentors", team: "marketing", fn: "outreach", due: -30, why: "Line up judges for each track and mentors for each shift." },
      { key: "rules", title: "Write the rules, judging rubric and code of conduct", team: "leadership", fn: "vice_president", due: -30, why: "Publish how entries are scored and what behavior is expected." },
      { key: "schedule", title: "Plan the schedule", team: "operations", fn: "programs", due: -30, why: "Opening, workshops, submission deadline, judging and awards. Tell entrants the deadline an hour earlier than the real one." },
      { key: "funding", title: "Submit the funding request", team: "finance", fn: "finance", due: -30, cond: "funding", why: "Apply at least 4 weeks ahead.", source: "R037-017" },
      { key: "prizes", title: "Name prizes as participation incentives", team: "finance", fn: "finance", due: -30, cond: "prize", why: "USG paperwork calls them participation incentives, not prizes or gifts. USG does not fund gift cards, cash prizes or raffles.", source: "R028-008 · R047-006 · R038-056 · R041-039" },
      SHARED.registry,
      SHARED.ritm,
      { key: "meals", title: "Plan meals for each event day", team: "finance", fn: "finance", due: -14, cond: "food", why: "Use Sun Devil Dining in student union spaces. Homemade food is not allowed.", source: "R05 · R08" },
      SHARED.foodPermit,
      SHARED.purchase,
      { key: "tools", title: "Set up submissions and judging tools", team: "operations", fn: "programs", due: -14, why: "Prepare the submission platform and the scoring sheet." },
      { key: "minors", title: "Follow the youth protection steps", team: "operations", fn: "membership", due: -14, ask: "under-18", why: "Participants under 18 bring ASU youth protection requirements.", source: "R056-001 · R056-002 · R056-003 · R056-004 · R056-005" },
      { key: "advisor", title: "Brief the advisor", team: "leadership", fn: "president", due: -14, why: "The advisor must attend when judges, sponsors or other outside people take part.", source: "R004-039" },
      { key: "universityRep", title: "Arrange the university representative", team: "leadership", fn: "president", due: -14, cond: "large", why: "Events over 250 people need a university representative present.", source: "R02 · R011-007" },
      { key: "volunteers", title: "Recruit volunteers and assign shifts", team: "operations", fn: "membership", due: -14, why: "Cover check-in, meals, the mentor area and judging." },
      { key: "teams", title: "Form teams for solo participants", team: "operations", fn: "programs", due: -2, why: "Plan a team-matching session before the opening." },
      { key: "briefJudges", title: "Brief judges and mentors", team: "marketing", fn: "outreach", due: -2, why: "Send the rubric, times and how submissions arrive." },
      SHARED.reminder,
      SHARED.finalCheck,
      { key: "checkIn", title: "Check in participants", team: "operations", fn: "programs", due: "day", why: "Confirm registrations and hand out badges." },
      { key: "judging", title: "Run judging and announce winners", team: "leadership", fn: "president", due: "lastDay", why: "Judge on the last event day and close with awards." },
      { key: "livestream", title: "Livestream or record the event", team: "marketing", fn: "marketing", due: "day", cond: "media", why: "Stream or record the opening and the awards." },
      at(SHARED.thanks, 7, { why: "Thank judges, mentors, sponsors and volunteers." }),
      SHARED.feedback,
      { key: "results", title: "Post results and an event recap", team: "marketing", fn: "marketing", due: 7, why: "Share winners, projects and photos." },
      { key: "prizeRecords", title: "Deliver prizes and record recipients", team: "finance", fn: "finance", due: 7, cond: "prize", why: "Keep a list of who received each item." },
      { key: "sponsorReport", title: "Send the sponsor report", team: "marketing", fn: "outreach", due: 14, cond: "partner", why: "Share entrant numbers, projects and photos." },
      at(SHARED.money, 14, { cond: "funding" }),
      SHARED.records,
    ],
  },
  {
    id: "preset-trip",
    name: "Trip, retreat or conference travel (ASU detailed)",
    description: "For off-campus visits, overnight retreats, and conferences or competitions elsewhere. Starts 60 days out; the hard parts are advisor approval, transportation, the roster with emergency contacts, and payments and reimbursement.",
    days: 1,
    groups: [-60, -30, -14, -7, -2, 7, 14],
    questions: [
      { id: "conference-entry", label: "Registers for a conference or competition" },
      { id: "overnight", label: "Overnight stay" },
      { id: "members-pay", label: "Members pay part of the cost" },
      { id: "international", label: "International travel" },
    ],
    tasks: [
      { key: "approve", title: "Approve the trip plan with the advisor", team: "leadership", fn: "president", due: -60, why: "Club travel needs the advisor's approval and presence.", source: "R004-039" },
      { key: "itinerary", title: "Plan the itinerary", team: "operations", fn: "programs", due: -60, why: "Departure, route, each day's plan and the return." },
      { key: "budget", title: "Build the budget and per-person cost", team: "finance", fn: "finance", due: -60, why: "Add transport, lodging, fees and meals, then divide per person." },
      { key: "travelFunding", title: "Apply for travel funding", team: "finance", fn: "finance", due: -60, cond: "funding", why: "USG travel funding follows each semester's application windows. It does not fund international or break travel.", source: "R037-109 · R037-113 · R027-009" },
      { key: "conference", title: "Register conference or competition entries", team: "operations", fn: "secretary", due: -60, ask: "conference-entry", why: "Register attendees before early rates and spots run out." },
      { key: "signups", title: "Open member sign-ups", team: "marketing", fn: "marketing", due: -30, why: "Share the cost, dates and sign-up deadline." },
      { key: "transport", title: "Book transportation", team: "operations", fn: "programs", due: -30, why: "A charter bus is preferred and personal cars are discouraged. 12- and 15-passenger vans are not allowed; rent from ASU's partners Enterprise or Hertz.", source: "R004-120 · R004-121 · R004-126 · R060-009 · R060-004" },
      { key: "lodging", title: "Book lodging", team: "operations", fn: "programs", due: -30, ask: "overnight", why: "Overnight trips must be reported. Book through ASU's travel system or the conference hotel.", source: "R004-190 · R058-014 · R058-016" },
      { key: "payments", title: "Collect member payments", team: "finance", fn: "finance", due: -30, ask: "members-pay", why: "Deposit payments in the club's account.", source: "R004-135" },
      { ...SHARED.registry, title: "Register the trip", why: "Register the trip in the Event Registry. Funded off-campus events must be registered.", source: "R01 · R010-001" },
      { key: "international", title: "Register international travel", team: "operations", fn: "programs", due: -30, ask: "international", why: "Register at least 2 weeks before departure; ASU's travel insurance costs about $3 a day.", source: "R057-002 · R057-007" },
      { key: "roster", title: "Collect the roster, emergency contacts and waivers", team: "operations", fn: "membership", due: -14, why: "Give the advisor the final roster and emergency contacts." },
      { key: "access", title: "Arrange accessibility needs", team: "operations", fn: "programs", due: -14, cond: "access", why: "Confirm accessible transport, lodging and activities." },
      { key: "meals", title: "Plan meals on the road", team: "finance", fn: "finance", due: -14, cond: "food", why: "USG-funded meals have per-person limits.", source: "R12" },
      SHARED.purchase,
      { key: "emergency", title: "Write the emergency plan", team: "leadership", fn: "vice_president", due: -7, why: "Decide how to tell ASU if someone is hurt or goes to a hospital.", source: "R004-209 · R004-211" },
      { key: "confirm", title: "Confirm transport and lodging", team: "operations", fn: "programs", due: -7, why: "Reconfirm pickup times, drivers and rooms." },
      { key: "packing", title: "Send the packing list and meeting point", team: "marketing", fn: "marketing", due: -2, why: "Share what to bring, where to meet and the departure time." },
      { key: "goNoGo", title: "Make the final go or no-go call", team: "leadership", fn: "president", due: -2, why: "Check weather, headcount and transport." },
      { key: "briefLeads", title: "Brief drivers and trip leads", team: "operations", fn: "programs", due: -2, why: "Go over the route, roster and emergency plan." },
      { key: "rollOut", title: "Take roll at departure", team: "operations", fn: "membership", due: "day", why: "Check everyone on the roster is present before leaving." },
      { key: "rollBack", title: "Take roll at return", team: "operations", fn: "membership", due: "lastDay", why: "Check everyone is back on the last day." },
      at(SHARED.thanks, 7, { why: "Thank hosts and speakers." }),
      SHARED.feedback,
      { key: "recap", title: "Share a trip recap", team: "marketing", fn: "marketing", due: 7, why: "Post photos and what the group learned." },
      { key: "receipts", title: "Submit itemized receipts and the expense report", team: "finance", fn: "finance", due: 7, cond: "funding", why: "Receipts must list each item.", source: "R058-005" },
      { key: "closeFunding", title: "Close the funding paperwork", team: "finance", fn: "finance", due: 14, cond: "funding", why: "Finish the funding follow-up so the money is not taken back." },
      SHARED.money,
      SHARED.records,
    ],
  },
]

export const PRESET_WORKFLOW_IDS: readonly string[] = PRESET_WORKFLOW_DEFINITIONS.map(item => item.id)

const ruleSource = (key: NonNullable<PresetTask["ruleStep"]>) => {
  const step = EVENT_STEPS.find(item => item.key === key)
  if (!step?.anchor || step.anchor.kind !== "rule") throw new Error(`Standard step ${key} has no school deadline.`)
  return step
}

const phaseOf = (task: PresetTask): StepTemplate["phase"] => {
  if (typeof task.due !== "number") return "run"
  if (task.due > 0) return "close"
  if (task.team === "finance") return "money"
  if (task.team === "marketing") return "marketing"
  return task.due <= -30 ? "plan" : "prepare"
}

/** An explicit standard branch, so a key shared with the standard workflow never inherits that step's branch or its condition. */
const branchFor = (task: PresetTask, phase: StepTemplate["phase"]): string => {
  const close = phase === "close"
  if (task.team === "finance") return close ? "close-finance" : "finance"
  if (task.team === "marketing") return close ? "close-marketing" : "marketing"
  return close ? "close-event" : "event-lead"
}

/** The club's team for a preset slot: its bound preset team, else the first team. Null when the club has no team. */
function teamFor(s: DemoState, key: WorkflowPresetTeam): string | null {
  const teams = s.org.workflowTeams ?? []
  const bound = s.org.workflowPresetTeamIds?.[key] ?? WORKFLOW_PRESET_TEAMS.find(item => item.key === key)!.id
  return teams.some(team => team.id === bound) ? bound : teams[0]?.id ?? null
}

/** One preset as a club's template content, or null when the club has no team to give its tasks. */
export function presetWorkflowContent(s: DemoState, definition: PresetDefinition): WorkflowTemplateContent | null {
  const stepTeams: Record<string, string> = {}
  const steps: StepTemplate[] = []
  for (const [order, task] of definition.tasks.entries()) {
    const team = teamFor(s, task.team)
    if (!team) return null
    stepTeams[task.key] = team
    const school = task.ruleStep ? ruleSource(task.ruleStep) : undefined
    steps.push({
      key: task.key,
      title: task.title,
      fn: task.fn,
      teamDefaultOwner: true,
      phase: school?.phase ?? phaseOf(task),
      placement: { branchId: branchFor(task, school?.phase ?? phaseOf(task)), order },
      ...(school ? { anchor: structuredClone(school.anchor), ruleIds: [...school.ruleIds!] } : {}),
      estDays: task.estDays ?? 1,
      tier: task.tier ?? "light",
      ...(task.cond ? { cond: task.cond } : {}),
      ...(task.ask ? { customCond: task.ask } : {}),
      why: task.why,
      source: task.source ?? "",
    })
  }
  return {
    name: definition.name,
    description: definition.description,
    kind: "custom",
    teamExecution: "dependencies",
    steps,
    teamMap: { version: 1, workflowId: definition.id, stepTeams },
    milestoneGraph: presetGraph(definition, steps, stepTeams),
    ...(definition.questions?.length ? { customConditions: structuredClone(definition.questions) } : {}),
  }
}

/** Deadline groups from the definition; every task that is not school-required sits on its group or event day. */
function presetGraph(definition: PresetDefinition, steps: StepTemplate[], stepTeams: Record<string, string>): WorkflowMilestoneGraph {
  const base = createWorkflowMilestoneGraph(steps, stepTeams, definition.days)
  const before = definition.groups.filter(offset => offset < 0).sort((a, b) => a - b)
  const after = definition.groups.filter(offset => offset > 0).sort((a, b) => a - b)
  const graph: WorkflowMilestoneGraph = {
    ...base,
    deadlineGroups: [
      ...before.map((offsetDays, index) => ({ id: `group-${index + 1}`, offsetDays })),
      { id: EVENT_DAY_GROUP_ID, offsetDays: 0 },
      ...after.map((offsetDays, index) => ({ id: `group-after-${index + 1}`, offsetDays, anchor: "event-end" as const })),
    ],
    routeDependencies: false,
    routeLinksCleared: true,
  }
  const firstDay = WORKFLOW_DAY_IDS[0], lastDay = WORKFLOW_DAY_IDS[definition.days - 1]
  const taskAnchors = { ...graph.taskAnchors }
  for (const task of definition.tasks) {
    if (task.due === "rule") continue
    if (task.due === "day" || task.due === "lastDay") { taskAnchors[task.key] = { eventDayId: task.due === "day" ? firstDay : lastDay, offsetDays: 0, unit: "calendar" }; continue }
    const id = task.due < 0 ? `group-${before.indexOf(task.due) + 1}` : `group-after-${after.indexOf(task.due) + 1}`
    const binding = deadlineBinding(graph, id)
    if (!binding) throw new Error(`${definition.id}: task ${task.key} has no deadline group at ${task.due}.`)
    taskAnchors[task.key] = anchorForDeadline(binding)
  }
  return { ...graph, taskAnchors }
}

/** The presets as saved templates (one published version each) for this club. */
export function presetWorkflowTemplates(s: DemoState): WorkflowTemplate[] {
  return PRESET_WORKFLOW_DEFINITIONS.flatMap(definition => {
    const content = presetWorkflowContent(s, definition)
    return content ? [{ id: definition.id, updatedOn: PRESET_WORKFLOW_SAVED_ON, versions: [{ ...content, version: 1, savedOn: PRESET_WORKFLOW_SAVED_ON }] }] : []
  })
}

// Codex's quick "Use preset" drafts (src/components/workflowLibrary/eventPresets.ts) use the same four event names, so these
// detailed versions carry an "(ASU detailed)" suffix and sit in the "Platypus preset" picker group. Loading this module
// (it is its own chunk) makes getWorkflowTemplates read them in.
registerPresetWorkflowTemplates(presetWorkflowTemplates)
