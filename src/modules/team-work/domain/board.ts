// Quadro da missão (#432, ADR 0019 §3): só uma visão do `status` das tarefas, sem estado próprio. Regras puras de tela
// (R15): quem decide cada movimento é a função do banco.
import { myActions, teamActions, type TaskStatus, type TaskView } from "./my-tasks";

export const boardStatuses = ["todo", "doing", "delivered", "approved"] as const satisfies readonly TaskStatus[];
export type BoardStatus = (typeof boardStatuses)[number];
export type BoardMove = "start" | "deliver" | "approve" | "return";

export function boardColumns<T extends TaskView>(tasks: readonly T[], me: string, onlyMine: boolean): { status: BoardStatus; tasks: T[] }[] {
  const shown = tasks.filter((t) => !onlyMine || t.assigneeId === me).toSorted((a, b) => a.dueOn.localeCompare(b.dueOn));
  return boardStatuses.map((status) => ({ status, tasks: shown.filter((t) => t.status === status) }));
}

/** Os movimentos entre colunas que esta pessoa pode pedir. Recusar, reatribuir e cancelar ficam na tela da equipe. */
export function boardMoves(task: TaskView & { createdBy: string | null }, me: string, canRun: boolean): BoardMove[] {
  const all: string[] = [...myActions(task, me), ...teamActions(task, me, canRun)];
  return (["start", "deliver", "approve", "return"] as const).filter((move) => all.includes(move));
}
