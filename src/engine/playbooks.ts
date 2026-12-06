import type { Anchor, Event, Node, Phase, Role, RoleFunction, StepCond, StepTemplate, WorkflowBranch } from "../data/types"
import { branchConditions, branchOf, isWorkflowCondition, placementOf, resolveBranches } from "./workflowBranches"
import { CORE_EVENT_STEP_KEYS, coreCondition, isCoreStep } from "./workflowPolicy"
import { EVENT_CHECKLIST } from "../data/eventChecklist"
export { CORE_EVENT_STEP_KEYS, FUNDING_CHAIN_KEYS } from "./workflowPolicy"

/**
 * Event playbook (plan §4, §11 "Playbook"). Built from SEO's own workflows:
 *   OA101 project initiation (swimlanes: president, outreach, programs, marketing, finance, EVP),
 *   OA102 execution, OA201 funding, the event template's T-90 / T-60 / T-30 / T-14 checklist,
 *   and the ASU rules R01–R16 (docs/RULES.md). Summary: docs/SEO_PLAYBOOK_REFERENCE.md.
 *
 * A step has no dates of its own. It has an anchor (an ASU rule or a club timing) and links to other
 * steps; the rule engine (schedule.ts) turns those into the three deadlines.
 */

export type { StepTemplate }

const rule = (ruleId: string, days: number, unit: "calendar" | "business"): Anchor => ({ kind: "rule", ruleId, days, unit })
const target = (days: number, unit: "calendar" | "business", label: string): Anchor => ({ kind: "target", days, unit, label })
export const CONDITIONS: Record<StepCond, (e: Event) => boolean> = {
  campus: e => e.venue === "campus", offcampus: e => e.venue === "offcampus", speaker: e => e.speaker,
  externalGuest: e => e.speaker || e.checks?.partner === true,
  usgFood: e => e.funding === "usg" && e.food !== "none", usgSpeaker: e => e.speaker && e.funding === "usg",
  offsite: e => e.food === "offsite", dining: e => e.food === "dining", onsite: e => e.food === "onsite", tbd: e => e.food === "tbd", food: e => e.food !== "none",
  funding: e => e.checks?.funding === true || e.funding !== "none", externalFood: e => e.checks?.externalFood === true || e.food === "offsite", onsiteFood: e => e.checks?.onsiteFood === true || e.food === "onsite",
  partner: e => e.checks?.partner === true, travel: e => e.checks?.travel === true, parking: e => e.checks?.parking === true, advisor: e => e.checks?.advisor === true,
  access: e => e.checks?.access === true, safety: e => e.checks?.safety === true, outdoor: e => e.checks?.outdoor === true, alcohol: e => e.checks?.alcohol === true,
  drone: e => e.checks?.drone === true, media: e => e.checks?.media === true, prize: e => e.checks?.prize === true, schoolApproval: e => e.checks?.schoolApproval === true || e.headcount >= 250,
  content: e => e.checks?.content === true, rsvp: e => e.checks?.rsvp === true, large: e => e.headcount >= 250 || ["safety", "outdoor", "alcohol", "drone", "travel"].some(k => e.checks?.[k as keyof NonNullable<Event["checks"]>] === true),
}

const checklistConditions = new Set<StepCond>(EVENT_CHECKLIST.map(item => item.key))
/** New selections mirror the event form; legacy branch and step conditions retain their rule semantics. */
export function branchMatchesEvent(event: Event, branch?: WorkflowBranch): boolean {
  const explicitSelections = branch?.conditions !== undefined
  return branchConditions(branch).every(condition => {
    if (!isWorkflowCondition(condition)) return false
    if (!explicitSelections) return CONDITIONS[condition](event)
    if (condition === "food") return event.food !== "none"
    if (condition === "speaker") return event.speaker
    if (event.checks !== undefined && checklistConditions.has(condition)) return event.checks[condition as keyof NonNullable<Event["checks"]>] === true
    return CONDITIONS[condition](event)
  })
}

/** A template's own condition is met only by an explicit yes on the event. */
export const customCondMet = (step: Pick<StepTemplate, "customCond">, event: Pick<Event, "customChecks">): boolean => step.customCond === undefined || event.customChecks?.[step.customCond] === true

/** The steps new events are built from: the club's own workflow if setup made one, else the standard one. */
export const orgSteps = (s: { org: { eventWorkflow?: { steps: StepTemplate[] } } }): StepTemplate[] => s.org.eventWorkflow?.steps ?? EVENT_STEPS

export const EVENT_STEPS: StepTemplate[] = [
  // Blue: every event gets this complete lifecycle. Names are intentionally short for the flow canvas.
  { key: "plan", title: "Write the event plan", fn: "programs", phase: "plan", estDays: 5, timing: { startDays: 65, dueDays: 60 }, tier: "light", anchor: target(60, "calendar", "Club timing: 60 days before the event"), why: "Define the purpose, operating scope and backup plan before routing work.", source: "PLAN-01" },
  { key: "backup", title: "Write a backup plan", fn: "programs", phase: "plan", anchor: target(60, "calendar", "Club timing: 60 days before the event"), estDays: 5, timing: { startDays: 65, dueDays: 60 }, tier: "light", dependsOn: ["plan"], why: "Document a workable fallback for venue, program, weather, or attendance changes.", source: "PLAN-01" },
  { key: "venuechoice", title: "Pick a venue", fn: "programs", phase: "plan", anchor: target(60, "calendar", "Club timing: 60 days before the event"), estDays: 5, timing: { startDays: 65, dueDays: 60 }, tier: "light", dependsOn: ["backup"], why: "Choose a candidate venue with capacity, access and setup needs.", source: "VENUE-01" },
  { key: "registry", title: "Register the event", fn: "programs", phase: "prepare", anchor: rule("R01", 14, "calendar"), estDays: 5, timing: { startDays: 65, dueDays: 60 }, tier: "medium", dependsOn: ["venuechoice"], ruleIds: ["R01"], why: "Events lead records the Event Registry submission and confirmation.", source: "R01" },
  { key: "venue", title: "Book the room", fn: "programs", phase: "prepare", anchor: target(60, "calendar", "Club timing: 60 days before the event"), estDays: 5, timing: { startDays: 65, dueDays: 60 }, tier: "light", dependsOn: ["registry"], why: "Request and confirm the permitted room, site, layout and capacity.", source: "VENUE-01" },
  { key: "moderator", title: "Confirm the host and staff", fn: "programs", phase: "prepare", anchor: target(25, "calendar", "Club timing: 25 days before the event"), estDays: 10, timing: { startDays: 60, dueDays: 25 }, tier: "light", dependsOn: ["venue"], why: "Confirm the moderator, host, and required event staffing.", source: "Organization standard" },
  { key: "materials", title: "Prepare event materials", fn: "programs", phase: "prepare", anchor: target(15, "calendar", "Club timing: 15 days before the event"), estDays: 5, timing: { startDays: 60, dueDays: 15 }, tier: "medium", dependsOn: ["moderator"], why: "Prepare the run-of-show materials, signage, slides and event items.", source: "Organization standard" },
  { key: "checkin", title: "Prepare check-in forms", fn: "programs", phase: "run", anchor: target(1, "business", "Check-in materials ready"), estDays: 1, timing: { startDays: 5, dueDays: 0 }, tier: "light", dependsOn: ["finalcheck"], why: "Prepare photo release, liability, and check-in forms for event day.", source: "Organization standard" },
  { key: "headcount", title: "Count attendance", fn: "programs", phase: "close", anchor: target(0, "calendar", "Club timing: on the event day"), estDays: 1, timing: { startDays: 0, dueDays: 0 }, tier: "light", dependsOn: ["checkin"], why: "Record the final attendance count after event day.", source: "Organization standard" },
  { key: "thankyou", title: "Send thank-you notes", fn: "secretary", phase: "close", anchor: target(-1, "calendar", "Club timing: 1 day after the event"), estDays: 1, timing: { startDays: 0, dueDays: -1 }, tier: "light", dependsOn: ["headcount"], why: "Send a concise thank-you to attendees, partners and contributors.", source: "Organization standard" },
  { key: "feedback", title: "Collect feedback", fn: "vice_president", phase: "close", anchor: target(-1, "calendar", "Club timing: 1 day after the event"), estDays: 1, timing: { startDays: 0, dueDays: -1 }, tier: "light", why: "Collect feedback and record a short reusable retrospective.", source: "CLOSE-03" },
  { key: "postmarketing", title: "Post an event recap", fn: "marketing", phase: "close", anchor: target(-1, "calendar", "Club timing: 1 day after the event"), estDays: 1, timing: { startDays: 0, dueDays: -1 }, tier: "light", why: "Publish an approved post-event recap or outcome update.", source: "Organization standard" },
  { key: "photoBackup", title: "Back up event photos", fn: "marketing", phase: "close", anchor: target(-7, "calendar", "Club timing: 7 days after the event"), estDays: 1, timing: { startDays: 0, dueDays: -7 }, tier: "light", why: "Save and back up approved event photos or media in the organization record.", source: "Organization standard" },
  { key: "invoice", title: "Collect invoices", fn: "finance", phase: "close", anchor: target(-7, "calendar", "Club timing: 7 days after the event"), estDays: 1, timing: { startDays: 0, dueDays: -7 }, tier: "light", dependsOn: ["headcount"], why: "Collect and verify invoices after the event.", source: "CLOSE-02" },
  { key: "attendance", title: "Submit attendance", fn: "finance", phase: "close", anchor: target(-7, "calendar", "Club timing: 7 days after the event"), estDays: 1, timing: { startDays: 0, dueDays: -7 }, tier: "light", why: "Submit attendance and the required business meal form.", source: "CLOSE-02" },
  { key: "spending", title: "Confirm payment or reimbursement", fn: "finance", phase: "close", anchor: target(-5, "business", "Club timing: 5 business days after the event"), estDays: 1, timing: { startDays: 0, dueDays: -5, unit: "business" }, tier: "light", dependsOn: ["attendance"], why: "Confirm payment or reimbursement from the respective funding source.", source: "CLOSE-02" },
  { key: "financeRecord", title: "Record income and spending", fn: "finance", phase: "close", anchor: target(-7, "business", "Club timing: 7 business days after the event"), estDays: 1, timing: { startDays: 0, dueDays: -7, unit: "business" }, tier: "light", dependsOn: ["spending"], why: "Record all event spending and income for tax-ready records.", source: "CLOSE-02" },
  { key: "documentation", title: "Save event records", fn: "secretary", phase: "close", anchor: target(-14, "calendar", "Club timing: 14 days after the event"), estDays: 1, timing: { startDays: 0, dueDays: -14 }, tier: "light", dependsOn: ["feedback"], why: "Preserve approved materials, decisions and reusable event records.", source: "CLOSE-03" },

  // Yellow: only selected situation-based routes create these tasks.
  { key: "partner", title: "Meet the partner", fn: "programs", phase: "plan", estDays: 1, tier: "light", cond: "externalGuest", why: "Align scope, roles and commitments with the outside party.", source: "SPEND-02" },
  { key: "speakerPacket", title: "Collect speaker details", fn: "programs", phase: "prepare", estDays: 2, tier: "medium", dependsOn: ["partner"], cond: "externalGuest", why: "Collect the speaker scope, headshot, quote and required agreement information.", source: "SPECIAL-04" },
  { key: "travel", title: "Plan guest travel", fn: "programs", phase: "prepare", estDays: 2, tier: "medium", dependsOn: ["speakerPacket"], cond: "externalGuest", why: "Document speaker or partner travel, transport and emergency coverage.", source: "TRAVEL-01" },
  { key: "partnerReview", title: "Review guest requirements", fn: "programs", phase: "prepare", estDays: 1, tier: "light", dependsOn: ["travel"], cond: "externalGuest", why: "Review partner or speaker requirements before final delivery.", source: "Organization standard" },
  { key: "parking", title: "Arrange guest parking", fn: "programs", phase: "prepare", estDays: 1, tier: "light", dependsOn: ["partnerReview"], cond: "externalGuest", why: "Validate guest parking, loading, shuttle or transport needs.", source: "VENUE-02" },
  // Purchasing chain (budget to order placed): required, but a new event gets it only when it needs funding (FUNDING_CHAIN_KEYS).
  { key: "budget", title: "Build the budget", fn: "finance", phase: "money", anchor: target(55, "calendar", "Club timing: 55 days before the event"), estDays: 3, timing: { startDays: 60, dueDays: 55 }, tier: "medium", dependsOn: ["plan"], why: "Build the budget and identify the funding source.", source: "FUND-02" },
  { key: "foodCompliance", title: "Get the food permit", fn: "finance", phase: "prepare", anchor: rule("R06", 14, "calendar"), estDays: 3, timing: { startDays: 60, dueDays: 55 }, tier: "medium", dependsOn: ["budget"], ruleIds: ["R06"], cond: "externalFood", why: "Resolve the food exception, permit or evidence needed before submitting a food budget.", source: "R06" },
  { key: "quotes", title: "Collect quotes", fn: "finance", phase: "money", anchor: target(50, "calendar", "Club timing: 50 days before the event"), estDays: 10, timing: { startDays: 60, dueDays: 50 }, tier: "medium", dependsOn: ["foodCompliance"], why: "Collect dated provider, speaker or vendor quotes for the budget route.", source: "FUND-04" },
  { key: "budgetRequest", title: "Submit the budget request", fn: "finance", phase: "money", anchor: target(49, "calendar", "Club timing: 49 days before the event"), estDays: 1, timing: { startDays: 60, dueDays: 49 }, tier: "heavy", dependsOn: ["quotes", "foodCompliance"], why: "Submit the budget, public purpose and supporting quote package.", source: "FUND-02 · FUND-04" },
  { key: "budgetApproval", title: "Get budget approval", fn: "finance", phase: "money", anchor: target(18, "calendar", "Club timing: 18 days before the event"), estDays: 1, timing: { startDays: 30, dueDays: 18 }, tier: "light", dependsOn: ["budgetRequest"], why: "Record the funding decision before any approval-dependent commitment.", source: "FUND-02" },
  { key: "purchaseRequest", title: "Submit the purchase request", fn: "finance", phase: "money", anchor: rule("R09", 10, "business"), estDays: 1, timing: { startDays: 30, dueDays: 18 }, tier: "light", dependsOn: ["budgetApproval"], ruleIds: ["R09"], why: "Route the approved purchase through the applicable purchasing process.", source: "R09" },
  { key: "purchaseApproval", title: "Get purchase approval", fn: "finance", phase: "money", estDays: 1, timing: { startDays: 30, dueDays: 10 }, tier: "light", dependsOn: ["purchaseRequest"], ruleIds: ["R09"], why: "Record purchase approval before ordering or reimbursement.", source: "R09" },
  { key: "advisor", title: "Involve the advisor", fn: "programs", phase: "prepare", estDays: 1, tier: "light", cond: "advisor", why: "Bring in the advisor when the event needs their participation or signature.", source: "PLAN-03" },
  { key: "access", title: "Check accessibility", fn: "programs", phase: "prepare", estDays: 3, tier: "medium", dependsOn: ["advisor"], cond: "access", why: "Confirm disability accommodations, accessible route, seating and accessible communications.", source: "VENUE-03" },
  { key: "security", title: "Plan security", fn: "programs", phase: "prepare", estDays: 4, tier: "heavy", dependsOn: ["access"], cond: "safety", why: "Identify security and elevated-risk needs before preparing the event plan.", source: "RISK-01" },
  { key: "eams", title: "Write the EAMS plan", fn: "programs", phase: "prepare", estDays: 3, tier: "medium", dependsOn: ["security"], cond: "safety", why: "Prepare the event and medical safety plan required by risk review.", source: "RISK-01" },
  { key: "permit", title: "Get permits and insurance", fn: "programs", phase: "prepare", estDays: 3, tier: "medium", dependsOn: ["eams"], cond: "safety", why: "Resolve permit, insurance or certificate requirements returned by risk review.", source: "RISK-01" },
  { key: "alcohol", title: "Get the alcohol permit", fn: "programs", phase: "prepare", anchor: rule("SPECIAL-03", 15, "calendar"), estDays: 15, tier: "heavy", dependsOn: ["permit"], ruleIds: ["SPECIAL-03"], cond: "alcohol", why: "Resolve alcohol permit, venue and insurance conditions before service.", source: "SPECIAL-03" },
  { key: "drone", title: "Get drone approval", fn: "programs", phase: "prepare", anchor: rule("SPECIAL-06", 15, "calendar"), estDays: 7, tier: "medium", dependsOn: ["permit"], ruleIds: ["SPECIAL-06"], cond: "drone", why: "Obtain the required unmanned aircraft approval before operating a drone.", source: "SPECIAL-06" },
  { key: "schoolApproval", title: "Get school approval", fn: "programs", phase: "prepare", estDays: 3, tier: "medium", dependsOn: ["alcohol", "drone"], cond: "schoolApproval", why: "Confirm the director, dean or college approval route for a 250+ event.", source: "PLAN-03" },
  { key: "marketingNeeds", title: "List marketing needs", fn: "marketing", phase: "marketing", anchor: target(58, "calendar", "Club timing: 58 days before the event"), estDays: 2, timing: { startDays: 60, dueDays: 58 }, tier: "light", why: "Identify audience, channels, timeline, and promotion needs.", source: "Organization standard" },
  { key: "contentCreation", title: "Create content", fn: "marketing", phase: "marketing", anchor: target(48, "calendar", "Club timing: 48 days before the event"), estDays: 10, timing: { startDays: 58, dueDays: 48 }, tier: "medium", dependsOn: ["marketingNeeds"], why: "Create approved copy, graphics, and campaign assets.", source: "Organization standard" },
  { key: "promotionItems", title: "Prepare promo items", fn: "marketing", phase: "marketing", anchor: target(38, "calendar", "Club timing: 38 days before the event"), estDays: 10, timing: { startDays: 48, dueDays: 38 }, tier: "light", dependsOn: ["contentCreation"], why: "Prepare promotional items, giveaways, or printed materials.", source: "Organization standard" },
  { key: "rsvp", title: "Open RSVPs", fn: "marketing", phase: "marketing", anchor: target(21, "calendar", "RSVPs open three weeks ahead"), estDays: 1, tier: "light", dependsOn: ["promotionItems"], cond: "rsvp", why: "Open registration and collect attendance intent.", source: "Organization standard" },
  { key: "content", title: "Share content", fn: "marketing", phase: "marketing", anchor: target(10, "calendar", "Club timing: 10 days before the event"), estDays: 7, timing: { startDays: 17, dueDays: 10 }, tier: "medium", dependsOn: ["rsvp"], why: "Distribute approved campaign content through selected channels.", source: "Organization standard" },
  { key: "reminder", title: "Send the event reminder", fn: "marketing", phase: "marketing", anchor: target(3, "calendar", "Club timing: 3 days before the event"), estDays: 1, timing: { startDays: 4, dueDays: 3 }, tier: "light", dependsOn: ["content"], why: "Send the final reminder to registered and intended attendees.", source: "Organization standard" },
  { key: "orderPlaced", title: "Place orders", fn: "finance", phase: "money", estDays: 2, timing: { startDays: 30, dueDays: 10 }, tier: "light", dependsOn: ["purchaseApproval"], ruleIds: ["R09"], why: "Place approved orders and record vendor commitments.", source: "R09" },
  { key: "finalcheck", title: "Run the final check", fn: "president", phase: "run", anchor: target(1, "calendar", "Club timing: 1 day before the event"), estDays: 5, timing: { startDays: 14, dueDays: 1 }, tier: "light", dependsOn: ["materials", "parking", "orderPlaced", "schoolApproval"], why: "Check every active route, alert stakeholders to changes, and confirm readiness.", source: "CLOSE-01" },
]

/* Legacy reference retained in Git history; this list is the active v1.0 standard. */
const LEGACY_EVENT_STEPS: StepTemplate[] = [
  // Plan (OA101)
  { key: "partner", title: "Meet the speaker or partner: goals, audience, format", fn: "outreach", phase: "plan", estDays: 2, tier: "medium", cond: "speaker",
    why: "Agree on what each side wants and what our members get before planning anything else.", source: "OA101 step 10; SEO T-90 checklist", consulted: ["programs"] },
  { key: "draft", title: "Draft the event plan: headcount, room, food, staffing", fn: "programs", phase: "plan", estDays: 2, tier: "medium", dependsOn: ["partner"],
    why: "Everyone else needs these numbers to start their part.", source: "OA101 step 20", consulted: ["finance", "marketing"] },
  { key: "mktneeds", title: "List marketing needs and estimate their cost", fn: "marketing", phase: "plan", estDays: 1, tier: "light", dependsOn: ["draft"],
    why: "Flyers, posts, tabling and giveaways all go into the budget.", source: "OA101 step 30", informed: ["finance"] },
  { key: "budget", title: "Build the budget and choose the funding source", fn: "finance", phase: "money", estDays: 2, tier: "medium", dependsOn: ["draft", "mktneeds"],
    why: "Funding is the most common outside delay, so it is planned first. Over budget means cut and recount.", source: "OA101 step 40; OA201 budget list", consulted: ["programs"] },
  { key: "approve", title: "Approve the event plan", fn: "president", phase: "plan", estDays: 1, tier: "light", dependsOn: ["budget"],
    why: "Check mission fit, feasibility and value before anyone spends time or money.", source: "OA101 step 50", informed: ["programs", "finance", "marketing", "outreach"] },

  // Prepare (OA102 logistics + ASU rules)
  { key: "registry", title: "Register the event in Event Registry", fn: "president", phase: "prepare", anchor: rule("R01", 30, "calendar"), estDays: 1, tier: "light", dependsOn: ["approve"], ruleIds: ["R01"], cond: "campus",
    why: "The room booking needs the RITM number this gives.", source: "OA102 step 64; SEO T-90 checklist", informed: ["programs"] },
  { key: "venue", title: "Reserve the room in Mazevo", fn: "programs", phase: "prepare", anchor: rule("R03", 16, "calendar"), estDays: 1, tier: "light", dependsOn: ["approve"], ruleIds: ["R03"], cond: "campus",
    why: "Only the top three officers can submit, and popular rooms go early.", source: "OA102 step 64; SEO T-90 checklist" },
  { key: "offvenue", title: "Confirm the off-campus venue (officers do not sign contracts)", fn: "programs", phase: "prepare", anchor: target(30, "calendar", "SEO checklist: venue settled a month ahead"), estDays: 2, tier: "medium", dependsOn: ["approve"], ruleIds: ["R14"], cond: "offcampus",
    why: "Student officers should not sign binding contracts; ask the advisor first.", source: "OA102 step 64" },
  { key: "ritm", title: "Add the RITM number to the room request", fn: "programs", phase: "prepare", anchor: rule("R04", 14, "calendar"), estDays: 1, tier: "light", dependsOn: ["registry", "venue"], ruleIds: ["R04"], cond: "campus",
    why: "Without it the room booking can be canceled with a fee.", source: "OA102 step 64" },
  { key: "advisor", title: "Confirm the advisor will attend", fn: "president", phase: "prepare", anchor: target(7, "calendar", "One week before the event"), estDays: 1, tier: "light", dependsOn: ["approve"], ruleIds: ["R02"],
    why: "Student-organization events need the advisor present; over 250 people also needs a university representative.", source: "R02" },
  { key: "quote", title: "Get the caterer quote and insurance certificate", fn: "finance", phase: "money", estDays: 1, tier: "light", dependsOn: ["approve"], ruleIds: ["R06"], cond: "offsite",
    why: "The Food Exception Request and the funding request both need the quote.", source: "OA201 purchase preparation" },
  { key: "foodex", title: "Submit the Food Exception Request", fn: "finance", phase: "prepare", anchor: rule("R06", 14, "calendar"), estDays: 1, tier: "light", dependsOn: ["quote"], ruleIds: ["R06"], cond: "offsite",
    why: "An outside caterer is not allowed without it.", source: "R06" },
  { key: "dining", title: "Order catering from Sun Devil Dining", fn: "programs", phase: "prepare", anchor: rule("R05", 14, "calendar"), estDays: 1, tier: "light", dependsOn: ["approve"], ruleIds: ["R05"], cond: "dining",
    why: "Union venues use Sun Devil Dining only.", source: "R05" },
  { key: "permit", title: "Apply for the temporary food permit ($85)", fn: "finance", phase: "prepare", anchor: rule("R07", 7, "business"), estDays: 1, tier: "light", dependsOn: ["approve"], ruleIds: ["R07", "R08"], cond: "onsite",
    why: "Food made on site needs a permit. Homemade food is not allowed.", source: "R07, R08" },
  { key: "foodplan", title: "Choose how the food is provided: Sun Devil Dining, a caterer or made on site", fn: "programs", phase: "prepare", estDays: 1, tier: "light", dependsOn: ["approve"], ruleIds: ["R05", "R06", "R07"], cond: "tbd",
    why: "Each option has its own ASU steps and deadlines. Choose early so the right one still fits.", source: "R05, R06, R07" },

  // Money (OA201 + USG)
  { key: "usg", title: "Submit the USG food request", fn: "finance", phase: "money", anchor: rule("R09", 10, "business"), estDays: 1, tier: "light", dependsOn: ["quote", "flyer", "budget"], ruleIds: ["R09", "R11"], cond: "usgFood",
    why: "Everything about the food waits on this approval.", source: "OA201 request funds; R09, R11" },
  { key: "sap", title: "Get the speaker's signed SAP agreement", fn: "president", phase: "money", estDays: 2, tier: "medium", dependsOn: ["partner"], ruleIds: ["R10"], cond: "usgSpeaker",
    why: "USG pays a guest only with a signed agreement on file.", source: "R10" },
  { key: "usgspeaker", title: "Submit the USG speaker request", fn: "finance", phase: "money", anchor: rule("R10", 14, "business"), estDays: 1, tier: "light", dependsOn: ["sap", "budget"], ruleIds: ["R10"], cond: "usgSpeaker",
    why: "Speaker payments need 14 business days and the signed agreement.", source: "OA201 request funds; R10" },

  // Marketing (OA102)
  { key: "flyer", title: "Finish the event flyer", fn: "marketing", phase: "marketing", estDays: 2, tier: "medium", dependsOn: ["approve"], ruleIds: ["R11"],
    why: "USG requires the flyer with the funding request, and RSVPs open with it.", source: "OA102 step 62" },
  { key: "partnerreview", title: "Partner reviews the marketing materials", fn: "outreach", phase: "marketing", estDays: 1, tier: "light", dependsOn: ["flyer"], cond: "speaker",
    why: "The partner signs off on how they are presented.", source: "OA102 step 65" },
  { key: "rsvp", title: "Publish the event and open RSVPs in Sun Devil Central", fn: "marketing", phase: "marketing", anchor: target(21, "calendar", "SEO timing: RSVPs open three weeks ahead"), estDays: 1, tier: "light", dependsOn: ["flyer", "partnerreview"],
    why: "Catering needs an RSVP count; no RSVPs nearly cost one club its food order.", source: "OA102 step 67; SEO T-30 checklist" },
  { key: "promo", title: "Launch the marketing push (posts, tabling, partner clubs)", fn: "marketing", phase: "marketing", anchor: target(14, "calendar", "SEO T-14 checklist: run the marketing plan"), estDays: 3, tier: "medium", dependsOn: ["rsvp"],
    why: "Turnout comes from the last two weeks of promotion.", source: "SEO T-14 checklist" },

  // Run
  { key: "review", title: "Full check: room, food, marketing, staffing", fn: "president", phase: "run", anchor: target(14, "calendar", "SEO T-14 checklist: full review"), estDays: 1, tier: "light",
    dependsOn: ["ritm", "offvenue", "foodex", "dining", "permit", "foodplan", "usg", "usgspeaker", "rsvp"],
    why: "The last moment to catch a gap while there is still time to fix it.", source: "SEO T-14 checklist (quality gate)", consulted: ["programs", "finance", "marketing"] },
  { key: "runshow", title: "Write the run-of-show and staffing plan", fn: "programs", phase: "run", anchor: target(7, "calendar", "SEO template: run-of-show a week ahead"), estDays: 1, tier: "light", dependsOn: ["review"],
    why: "Everyone knows their job on the night: check-in, host, photos, member welcome.", source: "SEO event template" },
  { key: "headcount", title: "Send the final headcount to the caterer", fn: "programs", phase: "run", anchor: target(4, "calendar", "Caterers usually need the count 3–4 days ahead"), estDays: 1, tier: "light", dependsOn: ["rsvp", "review"], cond: "food",
    why: "Order for about 40–50% of RSVPs; free evening events rarely fill.", source: "Team practice" },

  // Close
  { key: "feedback", title: "Collect feedback and write a short retro", fn: "vice_president", phase: "close", anchor: target(-3, "business", "OA101 step 70: within 3 business days after the event"), estDays: 1, tier: "light",
    why: "What worked goes into next year's playbook.", source: "OA101 step 70" },
  { key: "closeout", title: "Close out: receipts, reimbursement, attendance list", fn: "finance", phase: "close", anchor: target(-5, "business", "Within a week after the event"), estDays: 2, tier: "medium", ruleIds: ["R11"],
    why: "Unspent or undocumented money causes problems next term.", source: "OA201 finalize budget; R11" },
  { key: "archive", title: "Archive the plan, materials, attendance and lessons", fn: "secretary", phase: "close", anchor: target(-14, "calendar", "OA101 step 80: archive within two weeks"), estDays: 1, tier: "light", dependsOn: ["feedback", "closeout"],
    why: "The next officer starts from this, not from zero.", source: "OA101 step 80" },
]
void LEGACY_EVENT_STEPS

/** SEO event template cadence, shown as guide marks on the timeline. */
export const SEO_MILESTONES = [
  { days: 90, label: "T-90", items: "First partner meeting, food and funding plan, Event Registry, Sun Devil Central, room" },
  { days: 60, label: "T-60", items: "Audience check, materials and design, host, Plan B" },
  { days: 30, label: "T-30", items: "Purchase orders, slides review, second partner meeting, staffing, parking" },
  { days: 14, label: "T-14", items: "Run the marketing plan, full review, quality gate" },
]

/** Plan B library (mechanism 8). Used from WP5. */
export const PLAN_B = [
  { id: "nofood", label: "No-food version", when: "Funding or the food approval is late" },
  { id: "dues", label: "Pay from dues", when: "USG has not approved by the decision date" },
  { id: "smaller", label: "Smaller room, smaller order", when: "RSVPs are slow two weeks out" },
]

export const PHASE_LABEL: Record<Phase, string> = {
  plan: "Plan (OA101)",
  prepare: "Prepare (OA102)",
  money: "Money (OA201)",
  marketing: "Marketing",
  run: "Run",
  close: "Close out",
}

/** If a club has no role for a function, the work falls to the next one in this chain. */
const FALLBACK: Record<RoleFunction, RoleFunction[]> = {
  president: [],
  vice_president: ["secretary", "president"],
  finance: ["president"],
  programs: ["vice_president", "president"],
  marketing: ["president"],
  outreach: ["vice_president", "president"],
  secretary: ["vice_president", "president"],
  membership: ["secretary", "president"],
  advisor: ["president"],
}

// Titles are helpful, but a club may call its event officer "Operations Chair" or
// describe a treasurer's work only in the duties field.  Match that organization
// context before using a generic fallback, so a new workflow starts assigned to
// the people the club actually defined.
const DUTY_WORDS: Record<RoleFunction, RegExp> = {
  president: /presiden|chair|leadership|approve/i,
  vice_president: /vice president|deput|support.*president|coordinate/i,
  finance: /treasur|financ|budget|fund|purchas|receipt|reimburse/i,
  programs: /event|venue|speaker|logistic|schedule|program|operation/i,
  marketing: /market|content|promotion|social|design|brand|media/i,
  outreach: /outreach|partner|sponsor|relationship|external/i,
  secretary: /secretar|record|minute|document|archive|compliance/i,
  membership: /member|recruit|attendance|engagement/i,
  advisor: /advisor|adviser/i,
}

export function roleFor(roles: Role[], fn: RoleFunction): Role | undefined {
  const words = DUTY_WORDS[fn]
  const ranked = roles.map((r, index) => {
    const context = `${r.displayName} ${r.duties ?? ""}`
    return { r, index, score: (r.fn === fn ? 100 : 0) + (words.test(context) ? 20 : 0) }
  }).filter(x => x.score > 0).sort((a, b) => b.score - a.score || a.index - b.index)
  if (ranked[0]) return ranked[0].r
  for (const f of FALLBACK[fn]) {
    const r = roles.find(x => x.fn === f)
    if (r) return r
  }
  return roles[0]
}

interface StepSelection {
  requireCore?: boolean
  restoreMissingCore?: boolean
  /** A live event already decided which of its saved steps became tasks. */
  stepInclusion?: ReadonlyMap<string, boolean>
}

/** The steps that apply to this event, with links to skipped steps passed through to their own links. */
export function stepsFor(e: Event, steps?: StepTemplate[], branches?: readonly WorkflowBranch[], options: StepSelection = {}): StepTemplate[] {
  // Records saved before the structured v2 intake retain their former graph until store migration adds checks.
  // New and migrated activities always carry `checks` (including an empty object) and use the approved standard.
  const selectedSteps = steps ?? (e.checks === undefined ? LEGACY_EVENT_STEPS : EVENT_STEPS)
  // A club may customize names and non-core situation routes, but it cannot make a
  // lifecycle or purchasing step disappear through a condition or omission.
  const standard = new Map(EVENT_STEPS.map(step => [step.key, step]))
  const selected = new Map(selectedSteps.map(step => [step.key, step]))
  const requiresCore = options.requireCore ?? (selectedSteps === EVENT_STEPS || e.checks !== undefined)
  // A saved template version is the source of truth: a core step its author removed stays removed (restoreMissingCore: false).
  if (requiresCore) for (const key of CORE_EVENT_STEP_KEYS) {
    const step = selected.get(key) ?? (options.restoreMissingCore === false ? undefined : standard.get(key))
    if (step) selected.set(key, { ...step, cond: undefined, customCond: undefined })
  }
  const normalizedSteps = [...selected.values()]
  const definitions = resolveBranches(normalizedSteps, branches)
  // A core step is always made, except the purchasing chain of a new event that needs no funding (§11.5, workflowPolicy.ts).
  const coreMet = (s: StepTemplate) => { const cond = e.createdOn !== undefined ? coreCondition(s) : undefined; return cond === undefined || CONDITIONS[cond](e) }
  const applies = (step: StepTemplate) => requiresCore && isCoreStep(step) ? coreMet(step)
    : branchMatchesEvent(e, branchOf(step, definitions)) && (step.cond === undefined || (isWorkflowCondition(step.cond) && CONDITIONS[step.cond](e))) && customCondMet(step, e)
  const included = new Map(normalizedSteps.filter(step => options.stepInclusion?.get(step.key) ?? applies(step)).map(step => [step.key, step]))
  const all = new Map(normalizedSteps.map(s => [s.key, s]))
  const resolve = (key: string, seen = new Set<string>()): string[] => {
    if (included.has(key)) return [key]
    if (seen.has(key)) return []
    seen.add(key)
    return (all.get(key)?.dependsOn ?? []).flatMap(k => resolve(k, seen))
  }
  const resolved = new Map([...included.values()].map(s => [s.key, [...new Set((s.dependsOn ?? []).flatMap(k => resolve(k)))]]))
  // Drop links already implied by another path (A → B → C makes a direct A → C redundant).
  const ancestors = new Map<string, Set<string>>()
  const anc = (key: string, seen = new Set<string>()): Set<string> => {
    if (ancestors.has(key)) return ancestors.get(key)!
    const out = new Set<string>()
    if (seen.has(key)) return out
    seen.add(key)
    for (const d of resolved.get(key) ?? []) {
      out.add(d)
      for (const a of anc(d, seen)) out.add(a)
    }
    ancestors.set(key, out)
    return out
  }
  return [...included.values()].map(s => {
    const deps = resolved.get(s.key)!
    return { ...s, dependsOn: deps.filter(d => !deps.some(o => o !== d && anc(o).has(d))) }
  })
}

/**
 * Each standard step's effort and club timing before FB-6, by key. A club workflow saved before FB-6 has no `timing`; when a new
 * event is built from it, a standard step that still has this effort or anchor was not changed by the club, so it takes the
 * calibrated value. A value the club chose itself is kept.
 */
const PRE_FB6: Record<string, [number, Anchor | null]> = {
  plan: [1, target(60, "calendar", "Event scope target")], backup: [1, null], venuechoice: [1, null], registry: [3, rule("R01", 14, "calendar")],
  venue: [1, target(30, "calendar", "Venue planning target")], moderator: [1, null], materials: [2, null], checkin: [1, target(1, "business", "Check-in materials ready")],
  headcount: [1, target(-1, "calendar", "Post-event count")], thankyou: [1, target(-1, "business", "Within one business day after the event")],
  feedback: [1, target(-3, "business", "Within three business days after the event")], postmarketing: [1, target(-2, "business", "Post-event update")],
  photoBackup: [1, target(-4, "business", "Cloud backup")], invoice: [1, target(-2, "business", "Invoice closeout")], attendance: [1, target(-3, "business", "Business meal form")],
  spending: [1, target(-5, "business", "Payment closeout")], financeRecord: [1, target(-7, "business", "Financial closeout target")], documentation: [1, target(-14, "calendar", "Archive within two weeks")],
  budget: [2, null], foodCompliance: [3, rule("R06", 14, "calendar")], quotes: [3, null], budgetRequest: [7, target(42, "calendar", "Funding planning floor")],
  budgetApproval: [1, null], purchaseRequest: [1, rule("R09", 10, "business")], purchaseApproval: [1, null], marketingNeeds: [1, null], contentCreation: [2, null],
  promotionItems: [1, null], content: [2, null], reminder: [1, null], orderPlaced: [1, null], finalcheck: [1, target(14, "calendar", "Final readiness review")],
}
const anchorKey = (a: Anchor | null | undefined) => (a ? JSON.stringify(Object.entries(a).sort(([x], [y]) => x.localeCompare(y))) : "none")
const sameAnchor = (a: Anchor | null | undefined, b: Anchor | null | undefined) => anchorKey(a) === anchorKey(b)

/** The club changed a calibrated step's timing (its target): calibrate from the club's number, keeping the standard window length; no target left means "date it from the steps around it". */
function clubTiming(s: StepTemplate, std: StepTemplate): StepTemplate {
  const { timing: _drop, ...rest } = s
  void _drop
  const t = std.timing!
  if (s.anchor?.kind !== "target" || t.dueDays <= 0 || s.anchor.days <= 0) return rest
  return { ...rest, timing: { startDays: s.anchor.days + (t.startDays - t.dueDays), dueDays: s.anchor.days, ...(s.anchor.unit === "business" ? { unit: "business" as const } : {}) } }
}

/**
 * The step as the rule engine should date it (FB-6). Standard steps carry their calibrated timing. A club's own steps are left alone.
 * A standard step from a club workflow saved before FB-6 (no `timing`) takes the calibrated timing and effort, unless the club had changed them.
 */
export function calibratedStep(s: StepTemplate): StepTemplate {
  const std = s.custom ? undefined : EVENT_STEPS.find(x => x.key === s.key)
  if (!std?.timing) return s
  if (s.timing) return sameAnchor(s.anchor, std.anchor) ? s : clubTiming(s, std)
  const pre = PRE_FB6[s.key]
  const estDays = !s.startPolicy && pre && s.estDays === pre[0] ? std.estDays : s.estDays
  if (sameAnchor(s.anchor, std.anchor) || (pre && sameAnchor(s.anchor, pre[1]))) return { ...s, estDays, anchor: std.anchor, timing: { ...std.timing } }
  return clubTiming({ ...s, estDays }, std)
}

/** Turn the playbook into nodes for one event. A normal workflow step is assigned
 * straight to its accountable officer; only work with no owner is unclaimed. */
export function buildEventNodes(e: Event, roles: Role[], opts: { fundingAmount?: number; steps?: StepTemplate[]; branches?: readonly WorkflowBranch[]; mode?: "standard" | "custom"; explicitOwnersOnly?: boolean; restoreMissingCore?: boolean; stepInclusion?: StepSelection["stepInclusion"] } = {}): Node[] {
  const president = roleFor(roles, "president")
  const perHead = opts.fundingAmount && e.headcount ? opts.fundingAmount / e.headcount : 0
  // The legacy graph (pre-v1.0 records without checks) is never calibrated; the standard and club workflows are (FB-6).
  const calibrate = opts.mode !== "custom" && (!!opts.steps || e.checks !== undefined)
  return stepsFor(e, opts.steps, opts.branches ?? e.workflowBranches, { ...(opts.mode === "custom" ? { requireCore: false } : {}), restoreMissingCore: opts.restoreMissingCore, stepInclusion: opts.stepInclusion }).map(step => calibrate ? calibratedStep(step) : step).map(s => {
    const explicitOwner = s.ownerRoleId ? roles.find(r => r.id === s.ownerRoleId) : undefined
    const role = opts.explicitOwnersOnly ? explicitOwner : explicitOwner ?? roleFor(roles, s.fn)
    const ruleIds = [...(s.ruleIds ?? [])]
    if (s.key === "closeout" && perHead >= 25) ruleIds.push("R12")
    return {
      id: `${e.id}:${s.key}`,
      title: s.title,
      eventId: e.id,
      stepKey: s.key,
      phase: s.phase,
      placement: placementOf(s),
      ...(s.stepKind ? { stepKind: s.stepKind } : {}),
      ...(s.startPolicy ? { startPolicy: s.startPolicy } : {}),
      ...(s.cond ? { cond: s.cond } : {}),
      fn: s.fn,
      ownerId: role?.holderId ?? null,
      approverRoleId: role?.id === president?.id ? null : president?.id ?? null,
      consultedRoleIds: unique((s.consulted ?? []).map(f => roleFor(roles, f)?.id).filter(isStr).filter(id => id !== role?.id)),
      informedRoleIds: unique((s.informed ?? []).map(f => roleFor(roles, f)?.id).filter(isStr).filter(id => id !== role?.id)),
      dependsOn: (s.dependsOn ?? []).map(k => `${e.id}:${k}`),
      tier: s.tier,
      estDays: s.estDays,
      anchor: s.anchor ?? null,
      ...(s.timing ? { timing: { ...s.timing } } : {}),
      clubDeadlineOverride: null,
      officialDeadline: null,
      clubDeadline: null,
      latestStart: null,
      ruleIds: unique(ruleIds),
      status: role?.holderId ? "accepted" : "unclaimed",
      acceptedOn: role?.holderId ? e.date : null,
      waitingOn: null,
      draftLink: null,
      why: s.why,
      source: s.source,
      lastUpdate: null,
    }
  })
}

const isStr = (x: unknown): x is string => typeof x === "string"
const unique = <T,>(xs: T[]) => [...new Set(xs)]
