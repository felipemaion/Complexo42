// Séries da casa (#605, ADR 0029 §2). Regra pura de tela: só conforto (R15). Quem decide é `set_series`, no banco.

export type SeriesReason = "trail_done" | "direct_entry" | "criteria_met" | "missed_deliveries" | "missed_module" | "other";
export type SeriesMove = { to: string; reason: SeriesReason };

const demotionReasons: readonly SeriesReason[] = ["missed_deliveries", "missed_module", "other"];

/** O que dá para fazer a partir de `current`, na ordem da tela: primeiro subir, depois rebaixar. */
export function seriesMoves(levels: readonly string[], current: string): SeriesMove[] {
  const at = levels.indexOf(current);
  if (at < 0) return [];
  const next = levels[at + 1];
  const up: SeriesMove[] = [];
  if (next !== undefined) up.push({ to: next, reason: at === 0 ? "trail_done" : "criteria_met" });
  const direct = levels[2];
  if (at === 0 && direct !== undefined) up.push({ to: direct, reason: "direct_entry" });
  const down = levels
    .slice(0, at)
    .reverse()
    .flatMap((to) => demotionReasons.map((reason) => ({ to, reason })));
  return [...up, ...down];
}

/** O valor do campo "Mudar para": `série|motivo`. Nulo se não tiver essa forma. */
export function parseSeriesMove(value: unknown): { level: string; reason: string } | null {
  if (typeof value !== "string") return null;
  const found = /^([a-z]{1,8})\|([a-z_]{1,32})$/.exec(value);
  return found ? { level: found[1]!, reason: found[2]! } : null;
}
