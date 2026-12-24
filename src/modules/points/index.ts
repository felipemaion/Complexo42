// API pública do módulo de pontos (#32, ADR 0006).
export { adjustReasons, canCorrect, parseAdjustForm, parseCursor, pointsText, type AdjustReason, type HousePoints, type PointEntry } from "./domain/points";
export { adjustPoints, readPersonPoints, readPointsAccess, readPointsByHouse, type PointsAccess } from "./server/points";
