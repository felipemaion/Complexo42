// Leitura de "Minhas tarefas" (#431). Cliente com o JWT de quem está logado (R14): a RLS decide o que volta.
import "server-only";
import { z } from "zod";
import type { HouseClient } from "@/modules/houses";
import { OPEN_STATUSES, type TaskView } from "../domain/my-tasks";

const rows = z.array(
  z.object({
    id: z.string(),
    title: z.string(),
    status: z.enum(["todo", "doing", "delivered", "approved", "cancelled"]),
    assignee_id: z.string().nullable(),
    assigned_by: z.string().nullable(),
    due_on: z.string(),
    unit_id: z.string(),
    created_by: z.string().nullable(),
    points: z.number(),
    mission: z.object({ id: z.string(), title: z.string(), due_on: z.string() }),
    items: z.array(z.object({ done_at: z.string().nullable() })),
  }),
);

/** `openItems`: subitens ainda abertos (ADR 0025 §1), para "Entregar" pedir confirmação (T4). */
export type MyTask = TaskView & { teamId: string; title: string; missionId: string; missionTitle: string; missionDueOn: string; openItems: number; createdBy: string | null; points: number };

/**
 * As tarefas de que a pessoa é responsável, por prazo, no máximo 200. `openOnly` (o resumo do Início) filtra as abertas
 * no banco: sem isso, as aprovadas de prazo antigo ocupariam o limite e cortariam abertas da contagem.
 */
export async function readMyTasks(client: HouseClient, userId: string, { openOnly = false }: { openOnly?: boolean } = {}): Promise<MyTask[] | null> {
  const base = client
    .from("team_tasks")
    .select("id,title,status,assignee_id,assigned_by,due_on,unit_id,created_by,points,mission:team_missions!inner(id,title,due_on),items:team_task_items(done_at)")
    .eq("assignee_id", userId);
  const filtered = openOnly ? base.in("status", [...OPEN_STATUSES]) : base.neq("status", "cancelled");
  const { data, error } = await filtered.order("due_on", { ascending: true }).limit(200);
  const parsed = error ? null : rows.safeParse(data);
  if (!parsed?.success) return null;
  return parsed.data.map((r) => ({
    id: r.id, title: r.title, status: r.status, assigneeId: r.assignee_id, assignedBy: r.assigned_by,
    dueOn: r.due_on, teamId: r.unit_id, createdBy: r.created_by, points: r.points, missionId: r.mission.id, missionTitle: r.mission.title, missionDueOn: r.mission.due_on,
    openItems: r.items.filter((item) => item.done_at === null).length,
  }));
}
