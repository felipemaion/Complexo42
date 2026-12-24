// "Para fazer agora" (#678): que cartões a tela mostra a partir das contagens do banco. Quem pode decidir cada fila é do
// banco (`coordination_pending`); aqui só se arruma a ordem e o destino, e a tela sem o comando da fila não a mostra.
import { openSuggestionsLimit } from "@/modules/skills/domain/limits";
import type { CoordinationCommand } from "./coordination-screens";

export const pendingQueueKeys = ["waitlist", "reports", "deliveries", "academy", "swaps", "relocations", "series", "skills"] as const;
export type PendingQueue = (typeof pendingQueueKeys)[number];
/** `cap`: a fila lista no máximo isso, e há mais do que isso esperando; null quando mostra tudo. */
export type PendingCard = { queue: PendingQueue; total: number; cap: number | null; href: string };

// `cap` é o limite da lista de cada fila; `pending-caps.test.ts` falha se divergirem.
const QUEUES: Readonly<Record<PendingQueue, { command: CoordinationCommand; href: string; cap?: number }>> = {
  waitlist: { command: "waitlist", href: "/coordenacao/espera" },
  reports: { command: "messageReports", href: "/coordenacao/denuncias", cap: 200 },
  deliveries: { command: "missions", href: "/coordenacao/missoes?aprovar=1" },
  academy: { command: "academy", href: "/coordenacao/participacao", cap: 300 },
  swaps: { command: "teams", href: "/coordenacao/equipes" },
  // Sem comando próprio no menu: aparece onde o gestor cuida das equipes.
  relocations: { command: "teams", href: "/coordenacao/remanejamentos" },
  series: { command: "nationalSeries", href: "/coordenacao/series" },
  skills: { command: "skillsQueue", href: "/coordenacao/habilidades", cap: openSuggestionsLimit },
};

/** Os cartões da tela com esses comandos; null quando ela não tem fila nenhuma (a seção nem aparece). */
export function pendingCards(totals: ReadonlyMap<PendingQueue, number>, commands: readonly CoordinationCommand[]): PendingCard[] | null {
  const shown = new Set(commands);
  const queues = pendingQueueKeys.filter((queue) => shown.has(QUEUES[queue].command));
  if (queues.length === 0) return null;
  return queues.flatMap((queue) => {
    const total = totals.get(queue) ?? 0;
    const { href, cap } = QUEUES[queue];
    return total > 0 ? [{ queue, total, cap: cap !== undefined && total > cap ? cap : null, href }] : [];
  });
}
