// API pública do módulo de medalhas (#35).
export { badgeIcons, badgeLimits, parseBadgeForm, parseReason, type BadgeIcon } from "./domain/badge-form";
export {
  awardsShown,
  createBadge,
  grantBadge,
  readBadge,
  readGrantableBadges,
  readManagedBadges,
  revokeBadge,
  type Award,
  type BadgeDetail,
  type BadgeError,
  type BadgeUnit,
  type ManagedBadge,
} from "./server/badges";
