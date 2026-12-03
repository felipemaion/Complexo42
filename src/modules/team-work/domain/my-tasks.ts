// "Minhas tarefas" (#431, ADR 0019). Regras puras de tela: só conforto (R15), quem decide é cada função do banco.
export type TaskStatus = "todo" | "doing" | "delivered" | "approved" | "cancelled";
export type TaskView = { id: string; status: TaskStatus; assigneeId: string | null; assignedBy: string | null; dueOn: string };
export type MyAction = "start" | "deliver" | "refuse";

export const refusalReasons = ["no_time", "not_my_skill", "conflict", "other"] as const;

export function myActions(task: TaskView, me: string): MyAction[] {
  if (task.assigneeId !== me || (task.status !== "todo" && task.status !== "doing")) return [];
  const next: MyAction = task.status === "todo" ? "start" : "deliver";
  return task.assignedBy === me ? [next] : [next, "refuse"];
}

/**
 * A lista "Para redistribuir" (ADR 0019 §4): as sem responsável, por prazo, só para quem conduz a equipe ou para quem
 * distribuiu a tarefa. Para os demais a recusa não ganha destaque.
 */
export function toRedistribute<T extends TaskView>(tasks: readonly T[], me: string, canRun: boolean): T[] {
  return tasks
    .filter((t) => t.assigneeId === null && t.status === "todo" && (canRun || t.assignedBy === me))
    .toSorted((a, b) => a.dueOn.localeCompare(b.dueOn));
}

/** Datas `AAAA-MM-DD`. */
export function dueAfterMission(taskDue: string, missionDue: string): boolean {
  return taskDue > missionDue;
}

export type TeamAction = "approve" | "return" | "reassign" | "due" | "cancel";

/** O que se pode fazer na tarefa além do que é do responsável (ADR 0019 §7). Só conforto. */
export function teamActions(task: TaskView & { createdBy: string | null }, me: string, canRun: boolean): TeamAction[] {
  if (task.status === "approved" || task.status === "cancelled") return [];
  const ownCreation = task.createdBy === me && task.assigneeId === me;
  if (!canRun) return ownCreation ? ["due", "cancel"] : [];
  if (task.status === "delivered") return task.assigneeId === me ? ["due", "cancel"] : ["approve", "return", "due", "cancel"];
  return ["reassign", "due", "cancel"];
}
