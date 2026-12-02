import { canLead } from "./changeReview";
import { applySchedule } from "../engine/schedule";
import { addNotices } from "./taskWorkflow";
import { roleTasks, ROLE_START_PROMPTS } from "../lib/roleDossier";
const swap = (ids, from, to) => ids.map(id => id === from ? to : id).filter((id, i, all) => all.indexOf(id) === i);
export function changeRole(s, a) {
    if (!canLead(s))
        return s;
    if (a.kind === "startNote") {
        const role = s.roles.find(r => r.id === a.roleId), answer = a.answer.trim();
        if (!role || !Number.isInteger(a.index) || a.index < 0 || a.index >= ROLE_START_PROMPTS.length || answer.length > 300)
            return s;
        const notes = ROLE_START_PROMPTS.map((_, i) => i === a.index ? answer : role.startNotes?.[i] ?? "");
        return { ...s, roles: s.roles.map(r => r.id === role.id ? { ...r, startNotes: notes } : r) };
    }
    if (a.kind === "moveWork") {
        const from = s.roles.find(r => r.id === a.fromRoleId), to = s.roles.find(r => r.id === a.toRoleId);
        if (!from || !to || from.id === to.id)
            return s;
        const own = new Set(roleTasks(s, from, from.holderId).filter(n => n.status !== "done").map(n => n.id));
        const mine = new Set(s.contacts.filter(c => c.ownerRoleId === from.id).map(c => c.id));
        if (a.taskIds.some(id => !own.has(id)) || a.contactIds.some(id => !mine.has(id)) || (!a.taskIds.length && !a.contactIds.length))
            return s;
        return moved(s, from, to, new Set(a.taskIds), new Set(a.contactIds));
    }
    const role = s.roles.find(r => r.id === a.roleId), into = s.roles.find(r => r.id === a.intoRoleId);
    // The president role always stays, and a role someone still holds has to be handed over (to "nobody") first, so its work and people are not left behind.
    if (!role || !into || role.id === into.id || role.fn === "president" || role.holderId)
        return s;
    const rest = new Set(roleTasks(s, role, null).filter(n => n.status !== "done").map(n => n.id));
    let next = moved(s, role, into, rest, new Set(s.contacts.filter(c => c.ownerRoleId === role.id).map(c => c.id)));
    const steps = next.org.eventWorkflow?.steps;
    next = {
        ...next,
        nodes: next.nodes.map(n => n.approverRoleId === role.id || n.consultedRoleIds.includes(role.id) || n.informedRoleIds.includes(role.id)
            ? { ...n, approverRoleId: n.approverRoleId === role.id ? into.id : n.approverRoleId, consultedRoleIds: swap(n.consultedRoleIds, role.id, into.id), informedRoleIds: swap(n.informedRoleIds, role.id, into.id) } : n),
        org: withoutRole(steps?.some(st => st.ownerRoleId === role.id) ? { ...next.org, eventWorkflow: { ...next.org.eventWorkflow, steps: steps.map(st => st.ownerRoleId === role.id ? { ...st, ownerRoleId: into.id } : st) } } : next.org, role.id, into),
        // Roles that reported to the closed one now report to whoever it reported to.
        roles: next.roles.filter(r => r.id !== role.id).map(r => r.reportsToId === role.id ? { ...r, reportsToId: role.reportsToId ?? null } : r),
        archivedRoles: [...next.archivedRoles, { ...role, archivedOn: s.today, closedInto: into.id }],
    };
    return applySchedule(next);
}
/**
 * The closed role leaves the club's settings that name it, so they still save: workflow template drafts and saved versions (step
 * owners and branch default roles move to the role that takes over; an advisor cannot own a step, so its steps fall back to their
 * function), the role → team map (the closed role's entry goes; the other role keeps its own team), and the onboarding checklist
 * (items only for the closed role go to the other role; "hidden for" drops it). Returns the same object when nothing names the role.
 */
function withoutRole(org, closedId, into) {
    const owner = into.fn === "advisor" ? null : into.id;
    const content = (c) => {
        const steps = c.steps.some(st => st.ownerRoleId === closedId) ? c.steps.map(st => st.ownerRoleId === closedId ? { ...st, ownerRoleId: owner } : st) : c.steps;
        const branches = c.branches?.some(b => b.defaultRoleId === closedId) ? c.branches.map(b => b.defaultRoleId === closedId ? { ...b, defaultRoleId: into.id } : b) : c.branches;
        return steps === c.steps && branches === c.branches ? c : { ...c, steps, ...(branches ? { branches } : {}) };
    };
    let changed = false;
    const templates = org.workflowTemplates?.map(t => {
        const versions = t.versions.map(content), draft = t.draft && content(t.draft);
        if (draft === t.draft && versions.every((v, i) => v === t.versions[i]))
            return t;
        changed = true;
        return { ...t, versions, ...(draft ? { draft } : {}) };
    });
    const roleTeams = org.workflowRoleTeams && closedId in org.workflowRoleTeams ? Object.fromEntries(Object.entries(org.workflowRoleTeams).filter(([id]) => id !== closedId)) : org.workflowRoleTeams;
    const checklist = org.onboardingChecklist;
    const names = (item) => item.roleIds.includes(closedId) || item.hiddenFor.includes(closedId);
    const modules = checklist?.modules.some(m => m.items.some(names))
        ? checklist.modules.map(m => m.items.some(names) ? { ...m, items: m.items.map(item => names(item) ? { ...item, roleIds: swap(item.roleIds, closedId, into.id), hiddenFor: item.hiddenFor.filter(id => id !== closedId) } : item) } : m)
        : checklist?.modules;
    if (!changed && roleTeams === org.workflowRoleTeams && modules === checklist?.modules)
        return org;
    return { ...org, ...(changed ? { workflowTemplates: templates } : {}), ...(roleTeams !== org.workflowRoleTeams ? { workflowRoleTeams: roleTeams } : {}), ...(checklist && modules !== checklist.modules ? { onboardingChecklist: { ...checklist, modules: modules } } : {}) };
}
/** Open tasks and contacts to another role. Tasks become Not claimed and wait for the new holder to tap "I've got it" (nobody owns them if the role is open). */
function moved(s, from, to, taskIds, contactIds) {
    const owner = to.holderId;
    const nodes = s.nodes.map(n => taskIds.has(n.id) ? { ...n, fn: to.fn, ownerId: owner, ownerVersion: (n.ownerVersion ?? 0) + 1, status: "unclaimed", acceptedOn: null, assignedOn: s.today } : n);
    let next = applySchedule({
        ...s, nodes,
        contacts: s.contacts.map(c => contactIds.has(c.id) ? { ...c, ownerRoleId: to.id } : c),
        extensionRequests: s.extensionRequests.map(r => r.status === "pending" && taskIds.has(r.nodeId) ? { ...r, status: "cancelled" } : r),
        silenceCases: s.silenceCases.map(c => !c.closedOn && taskIds.has(c.nodeId) ? { ...c, closedOn: s.today } : c),
    });
    const first = [...taskIds][0];
    if (owner && first)
        next = addNotices(next, first, [owner], "info", `${taskIds.size} open task${taskIds.size === 1 ? "" : "s"} moved from ${from.displayName} to your role. Tap “I've got it” on each one you take.`, `move:${from.id}:${to.id}:${s.today}:${taskIds.size}`);
    return next;
}
