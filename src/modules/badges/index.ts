// API pública do módulo de medalhas (#35).
export { awardOrderField, awardShownField, badgeIcons, badgeLimits, parseAwardPrefsForm, parseBadgeForm, parseReason, type AwardPref, type BadgeIcon } from "./domain/badge-form";
export {
  awardsShown,
  createBadge,
  grantBadge,
  readBadge,
  readGrantableBadges,
  readManagedBadges,
  readMyBadges,
  readProfileBadges,
  revokeBadge,
  saveAwardPrefs,
  type Award,
  type BadgeDetail,
  type BadgeError,
  type BadgeUnit,
  type ManagedBadge,
  type Medal,
  type OwnMedal,
} from "./server/badges";
