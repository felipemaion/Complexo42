// Linha do tempo (#433): só o que a URL pode pedir e como a página anda. O que cada pessoa pode ler quem decide é
// `public.team_timeline`.
import { z } from "zod";

export const timelineEvents = [
  "mission_created", "mission_owner_changed", "mission_due_changed", "mission_completed", "mission_cancelled",
  "task_created", "task_assigned", "task_reassigned", "task_unassigned", "task_refused", "task_released", "task_due_changed",
  "task_started", "task_delivered", "task_returned", "task_approved", "task_cancelled",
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

/** A leitura pede um item a mais: se veio, há página mais antiga, a partir do último mostrado. */
export function timelinePage<T extends { id: number }>(rows: readonly T[], size: number): { items: T[]; next: number | null } {
  const items = rows.slice(0, size);
  return { items, next: rows.length > size ? (items.at(-1)?.id ?? null) : null };
}

export function whenBr(iso: string): string {
  return new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" }).format(new Date(iso));
}
