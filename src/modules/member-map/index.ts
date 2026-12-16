// API pública do mapa dos membros (#24).
export { bandFill, MAP_BANDS, parseBand, type MapBand } from "./domain/bands";
export { readMemberMap, type MapArea, type MapKind, type MapResult } from "./server/member-map";
export { rmspMap } from "./geo/rmsp";
export { spDistrictsMap } from "./geo/sp-districts";
export { spStateMap } from "./geo/sp-state";
export { brazilStatesMap } from "./geo/brazil-states";
export { readMapCoverage } from "./server/coverage";
