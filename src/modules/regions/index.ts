export {
  REGIONS_PATH,
  REGION_FIELDS,
  coordinatorErrors,
  coverageStates,
  createRegionErrors,
  isOwnEmail,
  parseCoordinatorRequest,
  parseCreateRegionRequest,
  regionNameLength,
  regionNameLengthChars,
  regionsErrorHref,
  regionsHref,
  type CoordinatorError,
  type CoordinatorState,
  type CreateRegionError,
  type StateUnit,
} from "./domain/regions";
export { createRegion, readRegionsScreen, type RegionItem, type RegionsScreen } from "./server/regions";
export { RegionCoordinatorForm, type RegionCoordinatorText } from "./components/region-coordinator-form";
