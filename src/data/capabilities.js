import { DEFAULT_EVENT_CREATORS } from "./settingsDefaults";
/** A current officer: not someone who has handed their role over (`leftOn`), and not a new person still waiting to take one (`incomingFor`). */
export const isOfficer = (p) => !p.leftOn && !p.incomingFor;
/** Current officers only: the people officer lists, pickers, validation and the AI work with. Former officers stay in `people` for history. */
export const officers = (s) => s.people.filter(isOfficer);
/** The role a person holds now: their own role, held by them, while they are a current officer. An unknown id holds nothing. */
export function heldRole(s, personId) {
    const person = s.people.find(p => p.id === personId);
    if (!person || !isOfficer(person))
        return undefined;
    const role = s.roles.find(r => r.id === person.roleId);
    return role?.holderId === person.id ? role : undefined;
}
/** The functions that lead the club: the president and the vice president. */
export const LEAD_FUNCTIONS = ["president", "vice_president"];
/** Functions that carry rights of their own. Moving a role into or out of one is `roles.setFunction` (the president only). */
export const PRIVILEGED_FUNCTIONS = ["president", "vice_president", "finance"];
/** Whether this person (by default the viewer) holds the president or vice-president role now. */
export const isLead = (s, personId = s.viewerId ?? "") => LEAD_FUNCTIONS.includes(heldRole(s, personId)?.fn);
/** Whether this person (by default the viewer) holds the president role now. */
export const isPresidentAs = (s, personId = s.viewerId ?? "") => heldRole(s, personId)?.fn === "president";
/** Who may create and change events when the club has not chosen (the president and VP). Defined with the other defaults. */
export { DEFAULT_EVENT_CREATORS };
export const eventCreatorsOf = (s) => s.org.settings.eventCreators ?? DEFAULT_EVENT_CREATORS;
/** The roles chosen to create and change events (used when `eventCreators` is "chosen"). */
export const eventCreatorRoleIdsOf = (s) => s.org.settings.eventCreatorRoleIds ?? [];
/**
 * Chosen event creators were stored as people (`eventCreatorIds`) before the overhaul. When saved data loads without the role list,
 * it is filled once from the roles those people hold now; former and incoming officers are dropped. `eventCreatorIds` is kept as it
 * was (export and rollback) and is no longer read. Returns the same object when there is nothing to fill.
 */
export function withEventCreatorRoles(s) {
    const settings = s.org?.settings;
    if (!settings || settings.eventCreatorRoleIds !== undefined || settings.eventCreatorIds === undefined || !Array.isArray(s.people) || !Array.isArray(s.roles))
        return s;
    const ids = Array.isArray(settings.eventCreatorIds) ? settings.eventCreatorIds : [];
    const eventCreatorRoleIds = [...new Set(ids.flatMap(id => { const role = typeof id === "string" ? heldRole(s, id) : undefined; return role ? [role.id] : []; }))];
    return { ...s, org: { ...s.org, settings: { ...settings, eventCreatorRoleIds } } };
}
/** The Playbook's managers (Settings › Playbook). Read here without the Playbook module; a missing or unknown value means the president and VP. */
const playbookManagers = (s) => {
    const who = s.playbook?.settings?.managers;
    return who === "president" || who === "officers" ? who : "lead";
};
/** May this person (by default the viewer) do this? */
export function can(s, capability, personId = s.viewerId) {
    const role = heldRole(s, personId);
    const officer = s.people.some(p => p.id === personId && isOfficer(p));
    const lead = LEAD_FUNCTIONS.includes(role?.fn), president = role?.fn === "president";
    switch (capability) {
        case "roles.setFunction":
        case "playbook.settings": return president;
        case "events.create":
        case "events.change": {
            // Change covers the date, name and headcount, and cancel, archive and delete (eventLifecycle.ts).
            if (lead)
                return true;
            const mode = eventCreatorsOf(s);
            return officer && (mode === "everyone" || (mode === "chosen" && !!role && eventCreatorRoleIdsOf(s).includes(role.id)));
        }
        case "funding.advance": return lead || role?.fn === "finance";
        case "budget.edit":
        case "profile.editOwn": return officer;
        case "playbook.manage": {
            const who = playbookManagers(s);
            return who === "president" ? president : who === "officers" ? officer : lead;
        }
        default: return lead;
    }
}
const LEADS = "the president and vice president";
const roleNames = (s, ids) => s.roles.filter(r => ids.includes(r.id)).map(r => r.displayName.trim()).filter(Boolean);
/** Who can, in words, for a blocked line: "the president and vice president", "the president", "the president, vice president and Treasurer". */
function whoCan(s, capability) {
    const list = (names) => names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
    switch (capability) {
        case "roles.setFunction":
        case "playbook.settings": return "the president";
        case "events.create":
        case "events.change": {
            const mode = eventCreatorsOf(s);
            if (mode === "everyone")
                return "current officers";
            const chosen = mode === "chosen" ? roleNames(s, eventCreatorRoleIdsOf(s)) : [];
            return chosen.length ? list(["the president", "vice president", ...chosen]) : LEADS;
        }
        case "funding.advance": return list(["the president", "vice president", ...(s.roles.some(r => r.fn === "finance") ? roleNames(s, s.roles.filter(r => r.fn === "finance").map(r => r.id)) : ["the finance officer"])]);
        case "budget.edit":
        case "profile.editOwn": return "current officers";
        case "playbook.manage": {
            const who = playbookManagers(s);
            return who === "president" ? "the president" : who === "officers" ? "current officers" : LEADS;
        }
        default: return LEADS;
    }
}
const VERB = {
    "club.edit": "change the club's details",
    "roles.edit": "change roles and the officer directory",
    "roles.setFunction": "make a role president, vice president or finance, or change it back",
    "workflow.edit": "change workflows and teams",
    "onboarding.edit": "change onboarding",
    "events.create": "create events",
    "events.change": "change, cancel or delete events",
    "events.editSteps": "change an event's steps",
    "funding.advance": "move funding forward",
    "budget.edit": "change budgets",
    "playbook.manage": "manage club rules in the Playbook",
    "playbook.settings": "change Playbook settings",
    "reports.review": "review reported answers",
    "invite": "invite officers",
    "profile.editOwn": "change preferences",
};
/** A short sentence naming who can, for a control the viewer cannot use; null when the viewer may. */
export function blockedReason(s, capability) {
    if (can(s, capability))
        return null;
    // Someone who has handed over or not yet taken a role reads everything but changes nothing.
    if (s.people.some(p => p.id === s.viewerId && !isOfficer(p)))
        return `Only current officers can ${VERB[capability]}.`;
    return `Only ${whoCan(s, capability)} can ${VERB[capability]}.`;
}
const ROWS = [
    { id: "club.edit", label: "Change the club's name, mission and goals", where: "club" },
    { id: "roles.edit", label: "Edit roles and the officer directory", where: "people" },
    { id: "roles.setFunction", label: "Make a role president, vice president or finance", where: "people" },
    { id: "invite", label: "Invite officers", where: "people" },
    { id: "events.create", label: "Create, change, cancel, archive and delete events", where: "permissions" },
    { id: "events.editSteps", label: "Edit an event's steps", where: "workflow" },
    { id: "workflow.edit", label: "Edit workflows and teams", where: "workflow" },
    { id: "onboarding.edit", label: "Edit onboarding readings and checklist", where: "onboarding" },
    { id: "funding.advance", label: "Start and move funding requests", where: "people" },
    { id: "budget.edit", label: "Edit event budgets", where: "people" },
    { id: "playbook.manage", label: "Manage club rules in the Playbook", where: "playbook" },
    { id: "playbook.settings", label: "Change Playbook settings", where: "playbook" },
    { id: "reports.review", label: "Review reported answers", where: "playbook" },
    { id: "profile.editOwn", label: "Change your own preferences", where: "me" },
];
/** The club's role titles for a function, or the function's own name when no role has it. */
function seats(s, fn, fallback) {
    const names = roleNames(s, s.roles.filter(r => r.fn === fn).map(r => r.id));
    return names.length ? names : [fallback];
}
function whoList(s, capability) {
    const president = seats(s, "president", "President"), leads = [...president, ...seats(s, "vice_president", "Vice president")];
    switch (capability) {
        case "roles.setFunction":
        case "playbook.settings": return president;
        case "events.create":
        case "events.change": {
            const mode = eventCreatorsOf(s);
            if (mode === "everyone")
                return ["Every current officer"];
            return [...new Set([...leads, ...(mode === "chosen" ? roleNames(s, eventCreatorRoleIdsOf(s)) : [])])];
        }
        case "funding.advance": return [...new Set([...leads, ...seats(s, "finance", "Finance")])];
        case "budget.edit":
        case "profile.editOwn": return ["Every current officer"];
        case "playbook.manage": {
            const who = playbookManagers(s);
            return who === "president" ? president : who === "officers" ? ["Every current officer"] : leads;
        }
        default: return leads;
    }
}
/** The rows of the generated "Who can do what" card, from the same rules `can` uses. */
export const capabilityRows = (s) => ROWS.map(row => ({ ...row, who: whoList(s, row.id) }));
