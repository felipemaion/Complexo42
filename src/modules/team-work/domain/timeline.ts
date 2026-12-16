// Linha do tempo (#433): só o que a URL pode pedir e como a página anda. O que cada pessoa pode ler quem decide é
// `public.team_timeline`.
import { z } from "zod";

export const timelineEvents = [
  "mission_created", "mission_owner_changed", "mission_due_changed", "mission_completed", "mission_cancelled",
  "task_created", "task_assigned", "task_reassigned", "task_unassigned", "task_refused", "task_released", "task_due_changed",
  "task_started", "task_delivered", "task_returned", "task_approved", "task_cancelled",
  "task_proposed", "task_proposal_accepted", "task_proposal_rejected",
  "task_dependency_added", "task_dependency_removed",
  "task_approval_required", "task_approval_not_required",
  "task_item_done", "task_item_undone",
] as const;
export type TimelineEvent = (typeof timelineEvents)[number];

export const timelinePageSize = 30;

const missionId = z.guid();
const cursor = z.string().regex(/^[1-9]\d{0,14}$/);

export function parseTimelineQuery(query: { missao?: unknown; antes?: unknown }): { missionId: string | null; before: number | null } {
  const mission = missionId.safeParse(query.missao);
  const before = cursor.safeParse(query.antes);
  return { missionId: mission.success ? mission.data : null, before: before.success ? Number(before.data) : null };
}

type Row = { id: number; event: string; taskId: string | null; at: string };

/** Criar já distribuindo grava dois eventos, da mesma tarefa e no mesmo instante (mesma transação). */
const isCreationPair = (assigned?: Row, created?: Row) =>
  assigned?.event === "task_assigned" && created?.event === "task_created" && assigned.taskId === created.taskId && assigned.at === created.at;

/**
 * A leitura pede dois itens a mais: um para saber se há página mais antiga e outro porque o par criada+distribuída na
 * divisa fica inteiro na mesma página.
 */
export function timelinePage<T extends Row>(rows: readonly T[], size: number): { items: T[]; next: number | null } {
  const items = rows.slice(0, isCreationPair(rows[size - 1], rows[size]) ? size + 1 : size);
  return { items, next: rows.length > items.length ? (items.at(-1)?.id ?? null) : null };
}

/** O par vira uma linha só (B3): a de criada, marcada como já distribuída. */
export function mergeCreation<T extends Row>(rows: readonly T[]): (T & { assigned?: boolean })[] {
  return rows.flatMap((row, i) => {
    if (isCreationPair(row, rows[i + 1])) return [];
    return [isCreationPair(rows[i - 1], row) ? { ...row, assigned: true } : row];
  });
}

export function whenBr(iso: string): string {
  return new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" }).format(new Date(iso));
}
