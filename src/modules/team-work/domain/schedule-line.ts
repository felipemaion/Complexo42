// O cronograma no celular (ADR 0024 §5): uma linha do tempo de cima para baixo. Regras puras de tela (R15).
import { daysBetween, type PlannedTask, type ScheduledTask } from "./schedule";

export type LineRow<T extends PlannedTask = PlannedTask> = Readonly<{ kind: "task"; entry: ScheduledTask<T> }> | Readonly<{ kind: "approvedBefore"; entries: ScheduledTask<T>[] }> | Readonly<{ kind: "today" }> | Readonly<{ kind: "missionDue" }>;

/** No mesmo dia: a marca de hoje, as tarefas e, por último, o prazo da missão. */
const RANK = { approvedBefore: 0, today: 0, task: 1, missionDue: 2 } as const;

/** As tarefas por prazo, com a marca de hoje e o prazo da missão no lugar de cada um. As aprovadas de antes de hoje vão juntas no começo. */
export function scheduleLine<T extends PlannedTask>(entries: readonly ScheduledTask<T>[], { today, missionDue }: Readonly<{ today: string; missionDue: string }>): LineRow<T>[] {
  const isApprovedBefore = ({ task }: ScheduledTask<T>) => task.status === "approved" && task.dueOn < today;
  const approved = entries.filter(isApprovedBefore).toSorted((a, b) => a.task.dueOn.localeCompare(b.task.dueOn));
  const placed: { on: string; start: string; row: LineRow<T> }[] = [
    ...(approved.length > 0 ? [{ on: "", start: "", row: { kind: "approvedBefore", entries: approved } as const }] : []),
    { on: today, start: "", row: { kind: "today" } },
    { on: missionDue, start: "", row: { kind: "missionDue" } },
    ...entries.filter((entry) => !isApprovedBefore(entry)).map((entry) => ({ on: entry.task.dueOn, start: entry.start, row: { kind: "task", entry } as const })),
  ];
  return placed.toSorted((a, b) => a.on.localeCompare(b.on) || RANK[a.row.kind] - RANK[b.row.kind] || a.start.localeCompare(b.start)).map((p) => p.row);
}

export type Moment = Readonly<{ kind: "approved" | "delivered" | "overdueDoing" | "overdueTodo" | "waiting" | "doing" | "starts" | "ready"; days: number }>;

/** A situação de uma tarefa hoje. `days`: há quanto atrasou, em quanto vence (fazendo) ou em quanto começa. */
export function momentOf({ task, start, waitingOn, isOverdue }: ScheduledTask, today: string): Moment {
  if (task.status === "approved" || task.status === "delivered") return { kind: task.status, days: 0 };
  if (isOverdue) return { kind: task.status === "doing" ? "overdueDoing" : "overdueTodo", days: daysBetween(task.dueOn, today) };
  if (waitingOn.length > 0) return { kind: "waiting", days: 0 };
  if (task.status === "doing") return { kind: "doing", days: daysBetween(today, task.dueOn) };
  return start > today ? { kind: "starts", days: daysBetween(today, start) } : { kind: "ready", days: 0 };
}

const SOON_DAYS = 2;

/** Merece o botão em destaque: a entregue que espera aprovação, a atrasada e a que vence logo e já pode andar. */
export function isPressing({ task, start }: ScheduledTask, today: string): boolean {
  if (task.status === "delivered") return true;
  return daysBetween(today, task.dueOn) <= SOON_DAYS && (task.status === "doing" || start <= today);
}
