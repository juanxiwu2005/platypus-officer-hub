import { validateClub, type ClubDraft } from "../../../data/settings"
import { fillEmails } from "../../../data/structure"
import type { WorkflowTeam } from "../../../data/types"
import { onboardingCopy } from "../../copy"
import type { OnboardingDraft } from "../../draft"
import { groupsError, setupRoleTeams } from "../setup/groups"

const c = onboardingCopy.founder.team

export type Finish = { ok: true; club: ClubDraft; teams: { teams: WorkflowTeam[]; roleTeams: Record<string, string> } } | { ok: false; problem: string }

/**
 * What Continue on Who does what passes to completeSetup (ob-7, 2026-12-02): the club with its mission, roles and officers (emails made from
 * the names, as before), and the work groups with each role's group. There is no first event any more: it moved to the phase 2 tour.
 * An empty mission (an address typed by hand past the Mission screen) becomes the standard line, editable in Settings; goals are never written.
 */
export function finishSetup(d: OnboardingDraft, team: { people: ClubDraft["people"] }): Finish {
  const club: ClubDraft = { ...d.club, people: fillEmails(team.people), mission: d.club.mission.trim() || c.mission, goals: [] }
  const error = validateClub(club) ?? groupsError(d.teams)
  if (error) return { ok: false, problem: error }
  return { ok: true, club, teams: { teams: d.teams.map(t => ({ id: t.id, name: t.name.trim() })), roleTeams: setupRoleTeams(d.teams, d.roleTeams, club.roles) } }
}
