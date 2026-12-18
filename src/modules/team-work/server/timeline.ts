// Leitura da linha do tempo (#433). `public.team_timeline` já devolve só o que quem chama pode ver; aqui só se decifram
// os nomes que vieram e se juntam os títulos das tarefas (RLS).
import "server-only";
import { z } from "zod";
import type { HouseClient } from "@/modules/houses";
import { refusalReasons } from "../domain/my-tasks";
import { mergeCreation, timelineEvents, timelinePage, timelinePageSize, type TimelineEvent } from "../domain/timeline";

const rows = z.array(
  z.object({
    id: z.number().int(), created_at: z.string(), mission_id: z.string(), task_id: z.string().nullable(), event: z.enum(timelineEvents),
    actor_id: z.string().nullable(), actor_name_enc: z.string().nullable(), subject_id: z.string().nullable(), subject_name_enc: z.string().nullable(),
    old_due_on: z.string().nullable(), new_due_on: z.string().nullable(), refusal_reason: z.enum(refusalReasons).nullable(),
    item_title: z.string().nullable(),
  }),
);
const titles = z.array(z.object({ id: z.string(), title: z.string() }));

type Decrypt = (value: string, context: { table: string; column: string; rowId: string }) => Promise<string>;

/** `null` em `actor`/`subject`: não há quem mostrar. `{ name: null }`: há, mas o nome não está disponível. */
export type TimelineItem = {
  id: number; at: string; missionId: string; taskTitle: string | null; event: TimelineEvent;
  /** Criada já com responsável: a linha vale pelas duas (B3). */
  assigned: boolean;
  actor: { name: string | null } | null; subject: { name: string | null } | null;
  oldDueOn: string | null; newDueOn: string | null; reason: (typeof refusalReasons)[number] | null;
  /** Eventos de subitem (ADR 0025): o título, ou `null` quando o subitem já foi tirado. */
  itemTitle: string | null;
};

export async function readTimeline(
  client: HouseClient, teamId: string, query: { missionId: string | null; before: number | null }, decrypt: Decrypt,
): Promise<{ items: TimelineItem[]; next: number | null } | null> {
  const { data, error } = await client.rpc("team_timeline", { p_team: teamId, p_mission: query.missionId, p_before: query.before, p_limit: timelinePageSize + 2 });
  const parsed = error ? null : rows.safeParse(data ?? []);
  if (!parsed?.success) return null;
  const page = timelinePage(parsed.data.map((r) => ({ ...r, taskId: r.task_id, at: r.created_at })), timelinePageSize);
  const taskIds = [...new Set(page.items.flatMap((r) => (r.task_id ? [r.task_id] : [])))];
  let titleOf = new Map<string, string>();
  if (taskIds.length > 0) {
    const found = await client.from("team_tasks").select("id,title").in("id", taskIds);
    const list = found.error ? null : titles.safeParse(found.data);
    if (!list?.success) return null;
    titleOf = new Map(list.data.map((t) => [t.id, t.title]));
  }
  const names = new Map<string, Promise<string | null>>();
  const person = async (id: string | null, enc: string | null) => {
    if (id === null) return null;
    if (!names.has(id)) names.set(id, enc ? decrypt(enc, { table: "profiles", column: "display_name_enc", rowId: id }).catch(() => null) : Promise.resolve(null));
    return { name: (await names.get(id)) ?? null };
  };
  const items = await Promise.all(
    mergeCreation(page.items).map(async (r): Promise<TimelineItem> => ({
      id: r.id, at: r.created_at, assigned: r.assigned ?? false, missionId: r.mission_id, taskTitle: r.task_id ? (titleOf.get(r.task_id) ?? null) : null, event: r.event,
      actor: await person(r.actor_id, r.actor_name_enc), subject: await person(r.subject_id, r.subject_name_enc),
      oldDueOn: r.old_due_on, newDueOn: r.new_due_on, reason: r.refusal_reason, itemTitle: r.item_title,
    })),
  );
  return { items, next: page.next };
}
