// "Minhas tarefas" (#431, ADR 0019). Regras puras de tela: só conforto (R15), quem decide é cada função do banco.
export type TaskStatus = "todo" | "doing" | "delivered" | "approved" | "cancelled";
export type TaskView = { id: string; status: TaskStatus; assigneeId: string | null; assignedBy: string | null; dueOn: string };
export type MyAction = "start" | "deliver" | "refuse";
/** Abertas: ainda são trabalho de quem é responsável. A entregue espera a aprovação. */
export const OPEN_STATUSES = ["todo", "doing"] as const satisfies readonly TaskStatus[];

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

/** O dia de hoje em Brasília, `AAAA-MM-DD`. */
export function todayBr(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(now);
}

/** O dia, em Brasília, de um instante do banco (`timestamptz`): o `created_at` das 22h é do mesmo dia, não do seguinte em UTC. */
export const dayBr = (timestamp: string): string => todayBr(new Date(timestamp));

/** Vencida (A1): o prazo passou e o trabalho ainda é de quem faz. Entregue, aprovada, cancelada ou recusada não atrasa. */
export function isOverdue(dueOn: string, status: string | null, today: string = todayBr()): boolean {
  return (status === null || (OPEN_STATUSES as readonly string[]).includes(status)) && dueOn < today;
}

/** O que a tarefa vale para o responsável de agora: quem criou não ganha os próprios pontos (ADR 0006). O banco lança. */
export function taskWorth(task: Readonly<{ points: number; createdBy: string | null; assigneeId: string | null }>): number {
  return task.assigneeId !== null && task.assigneeId === task.createdBy ? 0 : task.points;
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

export type TeamDigest<T> = { id: string; name: string; openCount: number; next: T[] };

/**
 * O resumo do Início (#540): cada equipe da pessoa com as tarefas abertas dela ali (a fazer ou fazendo), a contagem e
 * as `max` mais próximas pelo prazo. A entregue espera a aprovação e já não é trabalho da pessoa.
 */
export function teamDigest<T extends TaskView & { teamId: string }>(teams: readonly { id: string; name: string }[], tasks: readonly T[], max = 3): TeamDigest<T>[] {
  return teams.map((team) => {
    const open = tasks
      .filter((t) => t.teamId === team.id && (OPEN_STATUSES as readonly TaskStatus[]).includes(t.status))
      .toSorted((a, b) => a.dueOn.localeCompare(b.dueOn));
    return { id: team.id, name: team.name, openCount: open.length, next: open.slice(0, max) };
  });
}
