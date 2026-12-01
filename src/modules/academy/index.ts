export { academyFirstYear, academyYears, parseAcademyForm, parseStoredYears, serializeYears, type AcademyFormResult } from "./domain/years";
export {
  decideAcademy,
  listAcademyPending,
  readOwnAcademy,
  saveOwnAcademy,
  type AcademyClient,
  type AcademyDecisionError,
  type AcademyDeps,
  type AcademyError,
  type AcademyState,
  type PendingAcademy,
} from "./server/academy";
