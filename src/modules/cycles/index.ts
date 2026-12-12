// Ciclos (#607, ADR 0016): a tela da coordenação nacional.
export {
  autoWindowDates,
  CYCLE_FIELDS,
  cyclesView,
  formatDay,
  parseCycleId,
  parseDatesForm,
  parseWindowForm,
  type Cycle,
  type CycleError,
  type CyclesView,
  type WindowKind,
  type WindowMode,
  type WindowsAdmin,
} from "./domain/cycles";
export {
  closeCycle,
  createCycle,
  readCycles,
  readWindowsAdmin,
  reopenCycle,
  setCycleDates,
  setCycleWindow,
  startCycle,
  type CycleResult,
  type CyclesClient,
} from "./server/cycles";
