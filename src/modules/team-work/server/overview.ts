// Missões abertas e tarefas em aberto que a pessoa pode ver (#673). Cliente com o JWT dela (R14): a RLS decide o que volta.
import "server-only";
import { z } from "zod";
import type { HouseClient } from "@/modules/houses";
import { OPEN_STATUSES } from "../domain/my-tasks";

/** Para quem coordena, a entregue ainda está em aberto: falta aprovar. */
const PENDING = [...OPEN_STATUSES, "delivered"];

const missionRows = z.array(z.object({ id: z.string(), title: z.string(), unit_id: z.string(), due_on: z.string() }));
const taskRows = z.array(z.object({ unit_id: z.string(), status: z.enum(["todo", "doing", "delivered", "approved", "cancelled"]), assignee_id: z.string().nullable() }));

export async function readOpenWork(client: HouseClient) {
  const [missions, tasks] = await Promise.all([
    client.from("team_missions").select("id,title,unit_id,due_on").eq("status", "open").order("due_on", { ascending: true }).limit(1000),
    client.from("team_tasks").select("unit_id,status,assignee_id").in("status", PENDING).limit(1000),
  ]);
  const found = missions.error ? null : missionRows.safeParse(missions.data);
  const items = tasks.error ? null : taskRows.safeParse(tasks.data);
  if (!found?.success || !items?.success) return null;
  return {
    missions: found.data.map((m) => ({ id: m.id, title: m.title, teamId: m.unit_id, dueOn: m.due_on })),
    tasks: items.data.map((t) => ({ teamId: t.unit_id, status: t.status, assigneeId: t.assignee_id })),
  };
}
