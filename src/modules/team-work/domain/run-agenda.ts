// "Que eu coordeno" em agenda (#719): o que espera a pessoa primeiro, depois por prazo, em todas as equipes. Regra pura de tela (R15).
import { dueBands, type DueBandKey } from "./due-bands";
import type { TaskStatus } from "./my-tasks";

export type RunTask = Readonly<{ id: string; title: string; teamId: string; missionId: string; status: TaskStatus; assigneeId: string | null; dueOn: string; createdBy: string | null; points: number }>;
/** `total`: quantas a faixa tem; `items`: as que cabem na tela. `pinned` são as entregas que a pessoa pode aprovar. */
export type RunBand = Readonly<{ key: DueBandKey; total: number; items: RunTask[] }>;
export type RunAgenda = Readonly<{ bands: RunBand[]; shown: number; total: number }>;

/** Quem entregou não aprova a própria tarefa (ADR 0019 §7). */
export const canDecide = (task: Pick<RunTask, "status" | "assigneeId">, me: string): boolean => task.status === "delivered" && task.assigneeId !== me;

export function runAgenda(tasks: readonly RunTask[], openMissions: ReadonlySet<string>, me: string, today: string, limit: number): RunAgenda {
  const open = tasks.filter((task) => openMissions.has(task.missionId));
  const bands: RunBand[] = [];
  let shown = 0;
  for (const band of dueBands(open, (task) => ({ dueOn: task.dueOn, state: canDecide(task, me) ? "pinned" : task.status === "delivered" ? "delivered" : "open" }), today)) {
    const items = band.items.slice(0, limit - shown);
    if (items.length === 0) break;
    bands.push({ key: band.key, total: band.items.length, items });
    shown += items.length;
  }
  return { bands, shown, total: open.length };
}
