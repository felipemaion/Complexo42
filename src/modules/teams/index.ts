// API pública do módulo de equipes da coordenação (#28, #29).
export { isUuid, maxProfilesPerRequest, parseProfileIds, parseTeamName, teamMaxMembers, teamVacancies } from "./domain/team-form";
export {
  addTeamMembers,
  archiveTeam,
  createTeam,
  readManagedTeams,
  readTeam,
  removeTeamMember,
  setTeamLead,
  type ManagedTeam,
  type ParentUnit,
  type TeamDetail,
  type TeamError,
  type TeamMember,
} from "./server/teams";
export { readPersonHistory, type HistoryPeriod, type HistoryResult, type LeftReason } from "./server/history";
