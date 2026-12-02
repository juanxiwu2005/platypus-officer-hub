import { NOT_IN_TEAM, TEAM_TONES } from "../../../engine/teamOrgChart";
/**
 * Teams in `workflowTeams` order, each with its roles in role order; a team without roles has no columns and is left out.
 * Roles whose team is missing or unknown, and advisors (who never join workflow teams, as in teamOrgChart), come last under
 * "Not in a team".
 */
export function roleColumnGroups(roles, teams = [], roleTeams = {}) {
    const index = new Map(teams.map((t, i) => [t.id, i]));
    const teamOf = (r) => r.fn === "advisor" ? null : index.has(roleTeams[r.id]) ? roleTeams[r.id] : null;
    const groups = teams.map((t, i) => ({ teamId: t.id, name: t.name, tone: i % TEAM_TONES, roleIds: [] }));
    const none = { teamId: null, name: NOT_IN_TEAM, tone: null, roleIds: [] };
    for (const r of roles) {
        const id = teamOf(r);
        (id === null ? none : groups[index.get(id)]).roleIds.push(r.id);
    }
    return [...groups, none].filter(g => g.roleIds.length > 0);
}
/** The roles in column order: team by team, "Not in a team" last. */
export const columnRoles = (roles, groups) => {
    const byId = new Map(roles.map(r => [r.id, r]));
    return groups.flatMap(g => g.roleIds.map(id => byId.get(id)));
};
