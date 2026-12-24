// "Coordeno" em agenda (#719): o que espera a pessoa primeiro, depois por prazo, em todas as equipes. Regra pura de tela (R15).
import { dueBands, type DueBandKey } from "./due-bands";
import { OPEN_STATUSES, type TaskStatus } from "./my-tasks";
import { countTasks, matchesCounter, type Countable, type CounterCounts, type TaskCounter } from "./task-counters";

export type RunTask = Readonly<{ id: string; title: string; teamId: string; missionId: string; status: TaskStatus; assigneeId: string | null; dueOn: string; createdBy: string | null; points: number }>;
/** `total`: quantas a faixa tem; `items`: as que cabem na tela. `pinned` são as entregas que a pessoa pode aprovar. */
export type RunBand = Readonly<{ key: DueBandKey; total: number; items: RunTask[] }>;
/** `counts` é de todas as tarefas em aberto, com ou sem filtro. */
export type RunAgenda = Readonly<{ bands: RunBand[]; shown: number; total: number; counts: CounterCounts }>;

/** Quem entregou não aprova a própria tarefa (ADR 0019 §7). */
export const canDecide = (task: Pick<RunTask, "status" | "assigneeId">, me: string): boolean => task.status === "delivered" && task.assigneeId !== me;

export function runAgenda(tasks: readonly RunTask[], openMissions: ReadonlySet<string>, me: string, today: string, limit: number, only?: TaskCounter): RunAgenda {
  const all = tasks.filter((task) => openMissions.has(task.missionId));
  const countable = (task: RunTask): Countable => ({ dueOn: task.dueOn, isOpen: (OPEN_STATUSES as readonly TaskStatus[]).includes(task.status), canDecide: canDecide(task, me), isUnassigned: task.assigneeId === null });
  const open = only ? all.filter((task) => matchesCounter(only, countable(task), today)) : all;
  const bands: RunBand[] = [];
  let shown = 0;
  for (const band of dueBands(open, (task) => ({ dueOn: task.dueOn, state: canDecide(task, me) ? "pinned" : task.status === "delivered" ? "delivered" : "open" }), today)) {
    const items = band.items.slice(0, limit - shown);
    if (items.length === 0) break;
    bands.push({ key: band.key, total: band.items.length, items });
    shown += items.length;
  }
  return { bands, shown, total: open.length, counts: countTasks(all.map(countable), today) };
}
