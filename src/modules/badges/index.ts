// API pública do módulo de medalhas (#35).
export { awardOrderField, awardShownField, badgeLimits, badgeThresholdMax, parseAwardPrefsForm, parseBadgeForm, parseReason, type AwardPref } from "./domain/badge-form";
export { BADGE_IMAGE_UPLOAD_PATH, badgeImageFields, badgeImageLimits, badgeImageUrl, parseCrop, type BadgeCrop } from "./domain/badge-image";
export {
  awardsShown,
  createBadge,
  grantBadge,
  loadBadgeImage,
  replaceBadgeImage,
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
export { BadgeImage } from "./components/badge-image";
export { BadgeImageFields } from "./components/badge-image-fields";
