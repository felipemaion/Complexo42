export { HouseFlow } from "./components/house-flow";
export { OwnHouse } from "./components/own-house-card";
export { ChosenHouseAndTotem } from "./components/totem-medal";
export { HousePresentation, type HouseView } from "./components/house-presentation";
export { formatProgress, initialFlow, nextFlow } from "./domain/flow";
export type { FlowContext, FlowEvent, FlowState, HouseActionResult, HouseClient, HouseErrorCode, JoinMethod, Step } from "./types";
// Só no servidor (server-only): a página lê a casa aceita e o questionário.
export { readAcceptedHouse, readTransferWindow } from "./server/houses";
export { markNewsRead, readNewsParts } from "./server/news";
export { buildNewsFeed, type NewsEntry } from "./domain/news-feed";
export { archiveNews, publishNews, readHouseLeaderTargets, managedNewsShown, readManagedNews, readNewsUnits, type HouseLeaderTarget, type ManagedNews, type NewsScope } from "./server/news-admin";
export { newsDateBounds, parseNewsForm } from "./domain/news-form";
export { getQuestionnaire } from "./server/questionnaire";
export { readChangeHouse } from "./server/change-house-session";
export { sessionHouseClient } from "./server/session";
export { readHouseSeries, readMySeries, setSeries, type SetSeriesError, type SetSeriesResult } from "./server/series";
export { seriesMoves, type SeriesMove } from "./domain/series";
export { confirmedSteps, eraseNotice, trailComplete, trailDeadline } from "./domain/series-trail";
export {
  readMySeriesTrail, readSeriesPending, readSeriesTrail, reviewSeriesItem, saveSeriesItem, setSeriesVideo,
  type SeriesPending, type SeriesTrail, type SeriesTrailError, type SeriesTrailResult,
} from "./server/series-trail";
export { readNationalSeries, readOwnSeriesUnreviewable, type NationalSeriesPerson } from "./server/series-national";
export { requireCoordinationScreen, coordinationViewDeps, readCoordinationLinks } from "./server/coordination-session";
export { hasOpenCases } from "./server/open-cases";
export { canSeeResults, choseOtherHouse, listCases, listDelegationCandidates, listDelegations, listResults, openCase, openResult } from "./server/coordination-views";
export { changeHouse, grantQuestionnaireAccess, resolveAnalysis, revokeQuestionnaireAccess } from "./server/coordination";
export type { CaseRow, CandidateRow, DelegationRow, ResultRow } from "./server/coordination-views";
export { readOwnHouseCard, type OwnHouseCard } from "./server/own-house";
export { readMemberTotems } from "./server/member-totems";
export { readMemberHouses } from "./server/member-houses";
export { endHouseMembership, readEndedHouse, readHouseMembers, type EndHouseResult, type HouseMember } from "./server/house-members";
