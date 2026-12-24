// API pública do módulo de atividades (#527, ADR 0021).
export {
  activityDueState,
  activityDescriptionMaxLength,
  activityRefusalReasons,
  activitySteps,
  activityTitleMaxLength,
  isNationalPending,
  parseActivityForm,
  singleList,
  type Activity,
  type ActivityAction,
  type ActivityOrigin,
  type ActivityStep,
  type ListEntry,
  type ResponseStatus,
} from "./domain/activities";
export {
  courseCanMark,
  courseDayIso,
  courseFormats,
  courseLinkState,
  coursesToDo,
  courseWhen,
  openCourseInvites,
  parseCourseForm,
  splitCourses,
  type Course,
  type CourseAudience,
  type CourseFormat,
} from "./domain/courses";
export { readAttendanceList, readMyAttendance, saveAttendance, type AttendanceEntry } from "./server/attendance";
export {
  readActivityBadges,
  readActivityQueue,
  readActivityStaff,
  readActivityTargets,
  readHouseCourses,
  readHousePeople,
  readManagedActivities,
  readMyActivities,
  readTeamMemberActivities,
  runActivityCall,
  type ActivityError,
  type ActivityTarget,
  type ManagedActivity,
  type MemberActivity,
  type QueuedResponse,
} from "./server/activities";
export { linkCipherRow, linkOnHosts, parseActivityLinks, profileLinksFor, type LinkNetwork, type LinkReturnReason } from "./domain/link-checks";
export { readActivityLinkNetworks, readMyActivityLinks, readResponseLinks, saveActivityLinks, type LinkError, type LinksClient } from "./server/link-checks";
