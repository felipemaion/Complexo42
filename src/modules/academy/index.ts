export { academyFirstYear, academyYears, approvedCount, parseAcademyForm, type AcademyEntry, type AcademyFormResult, type YearState } from "./domain/years";
export {
  decideAcademyYear,
  listAcademyPending,
  readOwnAcademy,
  saveOwnAcademy,
  type AcademyClient,
  type AcademyDecisionError,
  type AcademyDeps,
  type AcademyError,
  type PendingAcademy,
} from "./server/academy";
