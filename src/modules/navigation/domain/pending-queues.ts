// "Para fazer agora" (#678): que cartões a tela mostra a partir das contagens do banco. Quem pode decidir cada fila é do
// banco (`coordination_pending`); aqui só se arruma a ordem e o destino, e a tela sem o comando da fila não a mostra.
import type { CoordinationCommand } from "./coordination-screens";

export const pendingQueueKeys = ["waitlist", "reports", "deliveries", "academy", "swaps", "skills"] as const;
export type PendingQueue = (typeof pendingQueueKeys)[number];
export type PendingCard = { queue: PendingQueue; total: number; href: string };

const QUEUES: Readonly<Record<PendingQueue, { command: CoordinationCommand; href: string }>> = {
  waitlist: { command: "waitlist", href: "/coordenacao/espera" },
  reports: { command: "messageReports", href: "/coordenacao/denuncias" },
  deliveries: { command: "missions", href: "/coordenacao/missoes?aprovar=1" },
  academy: { command: "academy", href: "/coordenacao/participacao" },
  swaps: { command: "teams", href: "/coordenacao/equipes" },
  skills: { command: "skillsQueue", href: "/coordenacao/habilidades" },
};

/** Os cartões da tela com esses comandos; null quando ela não tem fila nenhuma (a seção nem aparece). */
export function pendingCards(totals: ReadonlyMap<PendingQueue, number>, commands: readonly CoordinationCommand[]): PendingCard[] | null {
  const shown = new Set(commands);
  const queues = pendingQueueKeys.filter((queue) => shown.has(QUEUES[queue].command));
  if (queues.length === 0) return null;
  return queues.flatMap((queue) => {
    const total = totals.get(queue) ?? 0;
    return total > 0 ? [{ queue, total, href: QUEUES[queue].href }] : [];
  });
}
