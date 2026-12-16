// API pública do módulo de equipes da coordenação (#28, #29).
export { filterTeams } from "./domain/team-search";
export { isUuid, maxProfilesPerRequest, parseProfileIds, parseTeamName, teamMaxMembers, teamVacancies } from "./domain/team-form";
export {
  addTeamMembers,
  archiveTeam,
  createTeam,
  readManagedTeams,
  readManagerPaths,
  readTeam,
  readTeamRoles,
  removeTeamMember,
  setTeamLead,
  setTeamSpokesperson,
  type ManagedTeam,
  type ParentUnit,
  type TeamDetail,
  type TeamError,
  type TeamMember,
} from "./server/teams";
export { readPersonHistory, type HistoryPeriod, type HistoryResult, type LeftReason } from "./server/history";
export { houseNameForRole, managesAbove, teamRolesView, type MemberRole, type RoleSlot, type TeamRole, type TeamRolesView } from "./domain/team-roles";
export {
  ANY_TEAM,
  parseSwapDecisionForm,
  parseSwapRequestForm,
  swapDay,
  swapDayMonth,
  type MySwapRequest,
  type MyTeamSwap,
  type SwapAction,
  type TeamRef,
  type TeamSwapError,
  type TeamSwapStatus,
} from "./domain/team-swap";
export { cancelTeamSwap, decideTeamSwap, readMyTeamSwap, readTeamSwapQueue, requestTeamSwap, type TeamSwapQueueItem, type TeamSwapResult } from "./server/team-swap";
export { pageOf } from "./domain/team-page";
