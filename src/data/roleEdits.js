import { MAX_ROLES, newRole, rederiveFn, withBelow } from "./structure";
import { blockedReason, can, PRIVILEGED_FUNCTIONS } from "./capabilities";
/**
 * Change one role in the draft. A role's function is explicit (Settings overhaul ②B, 2026-12-02): a rename never changes it.
 * Pass `reFn` only for a new role that is not saved yet, whose function is then suggested from its title (`fnForRole`; still only
 * one president). A saved role changes function only through an explicit `fn` in the patch, which `roleChangeError` checks.
 */
export const patchRole = (roles, id, patch, reFn = false) => roles.map(r => r.id === id ? (reFn ? rederiveFn(roles, { ...r, ...patch }) : { ...r, ...patch }) : r);
const privileged = (fn) => !!fn && PRIVILEGED_FUNCTIONS.includes(fn);
/**
 * Why the club cannot save these roles' functions, or null. There is exactly one president. Moving a role into or out of president,
 * vice president or finance (a new role counts as moving in) is the president's (`roles.setFunction`). Removing roles is checked by
 * the save itself, not here.
 */
export function roleChangeError(s, nextRoles) {
    const presidents = nextRoles.filter(r => r.fn === "president").length;
    if (presidents > 1)
        return "The club has one president. Give the other role another function.";
    if (!presidents && s.roles.some(r => r.fn === "president"))
        return "Keep one role as president.";
    if (can(s, "roles.setFunction"))
        return null;
    const moved = nextRoles.some(r => { const before = s.roles.find(old => old.id === r.id)?.fn; return before !== r.fn && (privileged(before) || privileged(r.fn)); });
    return moved ? blockedReason(s, "roles.setFunction") : null;
}
export const patchPerson = (people, id, patch) => people.map(p => p.id === id ? { ...p, ...patch } : p);
/** ASU IDs are digits only (the input also caps them at 10). */
export const asuDigits = (value) => value.replace(/\D/g, "");
/** Roles this one may report to: never itself or a role below it, so the chain cannot loop. */
export const reportsToChoices = (roles, id) => { const below = withBelow(roles, id); return roles.filter(x => !below.has(x.id)); };
export const bossTitle = (roles, role) => roles.find(x => x.id === role.reportsToId)?.displayName ?? "Nobody (top)";
export const holderOf = (people, role) => people.find(p => p.id === role.holderId);
export const canAddRole = (roles) => roles.length < MAX_ROLES;
/** A new role reports to the president. */
export function addRole(roles) {
    const role = newRole("New role", roles.find(r => r.fn === "president")?.id ?? null);
    return { roles: [...roles, role], role };
}
/** Only an open position that is not the president can be removed here; officers' roles are closed in Handoff. */
export const canRemoveRole = (role, people) => !holderOf(people, role) && role.fn !== "president";
export const removeRole = (roles, id) => roles.filter(x => x.id !== id);
export const allEmails = (roles, people) => roles.map(r => holderOf(people, r)?.email ?? "").filter(Boolean).join(", ");
