// Missões abertas e tarefas em aberto que a pessoa pode ver (#673). Cliente com o JWT dela (R14): a RLS decide o que volta.
import "server-only";
import { z } from "zod";
import { chunks, range, readAllPages } from "@/lib/read-pages";
import type { HouseClient } from "@/modules/houses";
import type { MissionTask } from "../domain/mission-cards";
import type { ScheduleTask } from "../domain/missions-schedule";
import { dayBr, OPEN_STATUSES } from "../domain/my-tasks";
import type { RunTask } from "../domain/run-agenda";

/** Para quem coordena, a entregue ainda está em aberto: falta aprovar. */
const PENDING = [...OPEN_STATUSES, "delivered"];

const missionRows = z.array(z.object({ id: z.string(), title: z.string(), unit_id: z.string(), due_on: z.string() }));
const taskRows = z.array(z.object({ unit_id: z.string(), mission_id: z.string(), status: z.enum(["todo", "doing", "delivered", "approved", "cancelled"]), assignee_id: z.string().nullable() }));

/** As entregas à espera de aprovação de todas as equipes: decidem a ordem da lista antes de cortá-la em páginas (#677). */
export async function readDeliveredTasks(client: HouseClient, teamIds: readonly string[]) {
  const read = await Promise.all(
    chunks([...new Set(teamIds)]).map((ids) =>
      readAllPages((from, to) => range(client.from("team_tasks").select("unit_id,status,assignee_id").in("unit_id", ids).eq("status", "delivered").order("id", { ascending: true }), from, to)),
    ),
  );
  if (read.some((batch) => batch.error)) return null;
  const rows = taskRows.element.omit({ mission_id: true }).array().safeParse(read.flatMap((batch) => batch.data ?? []));
  return rows.success ? rows.data.map((t) => ({ teamId: t.unit_id, status: t.status, assigneeId: t.assignee_id })) : null;
}

export async function readOpenWork(client: HouseClient, teamIds: readonly string[]) {
  const unique = [...new Set(teamIds)];
  // Os ids vão no endereço da consulta: em lotes, ele não estoura com a árvore inteira da Nacional. Cada lote, por
  // páginas (#685): acima de 1000 linhas o PostgREST corta sem avisar, e as contagens sairiam menores.
  const read = await Promise.all(
    chunks(unique).map(async (ids) => {
      const [missions, tasks] = await Promise.all([
        readAllPages((from, to) =>
          range(
            client.from("team_missions").select("id,title,unit_id,due_on").eq("status", "open").in("unit_id", ids).order("due_on", { ascending: true }).order("id", { ascending: true }),
            from,
            to,
          ),
        ),
        readAllPages((from, to) =>
          range(client.from("team_tasks").select("unit_id,mission_id,status,assignee_id").in("unit_id", ids).in("status", PENDING).order("id", { ascending: true }), from, to),
        ),
      ]);
      const found = missions.error ? null : missionRows.safeParse(missions.data);
      const items = tasks.error ? null : taskRows.safeParse(tasks.data);
      return found?.success && items?.success ? { missions: found.data, tasks: items.data } : null;
    }),
  );
  if (read.some((batch) => batch === null)) return null;
  const all = read.flatMap((batch) => (batch ? [batch] : []));
  return {
    missions: all
      .flatMap((batch) => batch.missions)
      .map((m) => ({ id: m.id, title: m.title, teamId: m.unit_id, dueOn: m.due_on }))
      .sort((a, b) => a.dueOn.localeCompare(b.dueOn)),
    tasks: all.flatMap((batch) => batch.tasks).map((t) => ({ teamId: t.unit_id, missionId: t.mission_id, status: t.status, assigneeId: t.assignee_id })),
  };
}

// Só as situações que contam no andamento: a proposta (#704) e a cancelada nem são lidas.
const COUNTED = [...PENDING, "approved"];
const progressRows = z.array(taskRows.element.pick({ mission_id: true, status: true }).extend({ due_on: z.string() }));

/** A situação das tarefas das missões, para o andamento (#719). Nulo quando a leitura falha. */
export async function readMissionTasks(client: HouseClient, missionIds: readonly string[]): Promise<MissionTask[] | null> {
  const read = await Promise.all(
    chunks([...new Set(missionIds)]).map((ids) =>
      readAllPages((from, to) => range(client.from("team_tasks").select("mission_id,status,due_on").in("mission_id", ids).in("status", COUNTED).order("id", { ascending: true }), from, to)),
    ),
  );
  if (read.some((batch) => batch.error)) return null;
  const rows = progressRows.safeParse(read.flatMap((batch) => batch.data ?? []));
  return rows.success ? rows.data.map((t) => ({ missionId: t.mission_id, status: t.status, dueOn: t.due_on })) : null;
}

const runRows = z.array(taskRows.element.extend({ id: z.string(), title: z.string(), due_on: z.string(), created_by: z.string().nullable(), points: z.number() }));

/** As tarefas ainda não aprovadas das equipes que a pessoa coordena, para a agenda dela (#719). Nulo quando a leitura falha. */
export async function readRunTasks(client: HouseClient, teamIds: readonly string[]): Promise<RunTask[] | null> {
  const read = await Promise.all(
    chunks([...new Set(teamIds)]).map((ids) =>
      readAllPages((from, to) => range(client.from("team_tasks").select("id,title,unit_id,mission_id,status,assignee_id,due_on,created_by,points").in("unit_id", ids).in("status", PENDING).order("id", { ascending: true }), from, to)),
    ),
  );
  if (read.some((batch) => batch.error)) return null;
  const rows = runRows.safeParse(read.flatMap((batch) => batch.data ?? []));
  return rows.success ? rows.data.map((t) => ({ id: t.id, title: t.title, teamId: t.unit_id, missionId: t.mission_id, status: t.status, assigneeId: t.assignee_id, dueOn: t.due_on, createdBy: t.created_by, points: t.points })) : null;
}

const scheduleRows = z.array(
  taskRows.element.omit({ unit_id: true }).extend({ id: z.string(), title: z.string(), due_on: z.string(), starts_on: z.string().nullable(), created_at: z.string(), requires_approval: z.boolean() }),
);
const linkRows = z.array(z.object({ task_id: z.string(), depends_on: z.string() }));

/** As tarefas destas missões, com as dependências, para o cronograma de todas juntas (#719). Nulo quando a leitura falha. */
export async function readScheduleTasks(client: HouseClient, missionIds: readonly string[]): Promise<ScheduleTask[] | null> {
  const read = await Promise.all(
    chunks([...new Set(missionIds)]).flatMap((ids) => [
      readAllPages((from, to) => range(client.from("team_tasks").select("id,title,mission_id,status,assignee_id,due_on,starts_on,created_at,requires_approval").in("mission_id", ids).in("status", COUNTED).order("id", { ascending: true }), from, to)).then((batch) => ({ ...batch, isLinks: false })),
      readAllPages((from, to) => range(client.from("team_task_dependencies").select("task_id,depends_on").in("mission_id", ids).order("task_id", { ascending: true }).order("depends_on", { ascending: true }), from, to)).then((batch) => ({ ...batch, isLinks: true })),
    ]),
  );
  if (read.some((batch) => batch.error)) return null;
  const rowsOf = (isLinks: boolean) => read.filter((batch) => batch.isLinks === isLinks).flatMap((batch) => batch.data ?? []);
  const rows = scheduleRows.safeParse(rowsOf(false));
  const links = linkRows.safeParse(rowsOf(true));
  if (!rows.success || !links.success) return null;
  const before = Map.groupBy(links.data, (link) => link.task_id);
  return rows.data.map((t) => ({
    id: t.id, title: t.title, missionId: t.mission_id, status: t.status, assigneeId: t.assignee_id, dueOn: t.due_on, startsOn: t.starts_on,
    createdOn: dayBr(t.created_at), requiresApproval: t.requires_approval, dependsOn: (before.get(t.id) ?? []).map((link) => link.depends_on),
  }));
}
