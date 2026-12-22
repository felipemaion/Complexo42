// Leituras e escritas das atividades (#527). Cliente com o JWT de quem está logado (R14): cada função do banco decide.
import "server-only";
import { z } from "zod";
import type { HouseClient } from "@/modules/houses";
import type { Activity, ActivityCall, ActivityOrigin, ResponseStatus } from "../domain/activities";
import type { Course } from "../domain/courses";

export type Decrypt = (value: string, context: { table: string; column: string; rowId: string }) => Promise<string>;

const origin = z.enum(["national", "state", "region", "house"]);
const status = z.enum(["open", "closed", "cancelled"]);
const response = z.enum(["doing", "delivered", "approved", "refused"]);

async function read<T>(client: HouseClient, rpc: string, args: Record<string, unknown>, row: z.ZodType<T>): Promise<T[] | null> {
  const { data, error } = await client.rpc(rpc, args);
  const parsed = error ? null : z.array(row).safeParse(data ?? []);
  return parsed?.success ? parsed.data : null;
}

/** O nome decifrado; o que não decifra vira nulo, sem derrubar a tela. */
async function nameOf(value: string | null, personId: string, decrypt: Decrypt): Promise<string | null> {
  if (!value) return null;
  try {
    return await decrypt(value, { table: "profiles", column: "display_name_enc", rowId: personId });
  } catch {
    return null;
  }
}

const mine = z.object({
  id: z.string(), title: z.string(), description: z.string().nullable(), due_on: z.string(), status, origin, individual: z.boolean(), response_status: response.nullable(),
  course: z.boolean(), required: z.boolean(), link_networks: z.array(z.string()).nullable().default(null),
  points: z.number(), badge_name: z.string().nullable(),
});

export async function readMyActivities(client: HouseClient): Promise<Activity[] | null> {
  const rows = await read(client, "my_activities", {}, mine);
  return rows?.map((r) => ({ id: r.id, title: r.title, description: r.description, dueOn: r.due_on, status: r.status, origin: r.origin, individual: r.individual, response: r.response_status, course: r.course, required: r.required, linkNetworks: r.link_networks ?? [], points: r.points, badgeName: r.badge_name })) ?? null;
}

export type MemberActivity = {
  personId: string; activityId: string; title: string; dueOn: string; origin: ActivityOrigin; house: string | null; response: ResponseStatus | null;
  /** Falso no curso aberto de outra casa (#740): optativo para o membro. */
  required: boolean;
};

const member = z.object({ profile_id: z.string(), activity_id: z.string(), title: z.string(), due_on: z.string(), origin, house_key: z.string().nullable(), response_status: response.nullable(), required: z.boolean() });

/** As atividades dos membros atuais, para quem conduz a equipe (#704): o banco devolve vazio para os demais. */
export async function readTeamMemberActivities(client: HouseClient, teamId: string): Promise<MemberActivity[] | null> {
  const rows = await read(client, "team_member_activities", { p_team: teamId }, member);
  return rows?.map((r) => ({ personId: r.profile_id, activityId: r.activity_id, title: r.title, dueOn: r.due_on, origin: r.origin, house: r.house_key, response: r.response_status, required: r.required })) ?? null;
}

/** As medalhas que quem publica já pode conceder (#704). Falha: lista vazia, para publicar sem medalha continuar possível. */
export async function readActivityBadges(client: HouseClient): Promise<{ id: string; name: string }[]> {
  return (await read(client, "activity_badge_options", {}, z.object({ id: z.string(), name: z.string() }))) ?? [];
}

/** Publica ou aprova em algum lugar? A mesma guarda das leituras caras no banco (#639). Nulo se não deu para saber. */
export async function readActivityStaff(client: HouseClient): Promise<boolean | null> {
  const { data, error } = await client.rpc("activity_staff", {});
  return error || typeof data !== "boolean" ? null : data;
}

export type ActivityTarget = { unitId: string; unitName: string; house: string | null; origin: ActivityOrigin };

export async function readActivityTargets(client: HouseClient): Promise<ActivityTarget[] | null> {
  const rows = await read(client, "activity_targets", {}, z.object({ unit_id: z.string(), unit_name: z.string(), house_key: z.string().nullable(), origin }));
  return rows?.map((r) => ({ unitId: r.unit_id, unitName: r.unit_name, house: r.house_key, origin: r.origin })) ?? null;
}

export async function readHousePeople(client: HouseClient, unitId: string, house: string, decrypt: Decrypt): Promise<{ id: string; name: string | null }[] | null> {
  const rows = await read(client, "activity_house_people", { p_unit: unitId, p_house: house }, z.object({ profile_id: z.string(), display_name_enc: z.string().nullable() }));
  if (!rows) return null;
  const people = await Promise.all(rows.map(async (r) => ({ id: r.profile_id, name: await nameOf(r.display_name_enc, r.profile_id, decrypt) })));
  return people.toSorted((a, b) => (a.name ?? "").localeCompare(b.name ?? "", "pt-BR"));
}

const managed = z.object({
  id: z.string(), title: z.string(), description: z.string().nullable(), due_on: z.string(), status, origin,
  house_key: z.string().nullable(), unit_name: z.string(), delivered: z.number(), approved: z.number(), can_manage: z.boolean(),
  points: z.number(), points_editable: z.boolean(),
});

export type ManagedActivity = {
  id: string; title: string; description: string | null; dueOn: string; status: Activity["status"]; origin: ActivityOrigin;
  house: string | null; unitName: string; delivered: number; approved: number; canManage: boolean;
  points: number;
  /** Só antes da primeira resposta. */
  pointsEditable: boolean;
};

export async function readManagedActivities(client: HouseClient, activityId: string | null = null): Promise<ManagedActivity[] | null> {
  const rows = await read(client, "managed_activities", { p_activity: activityId }, managed);
  return (
    rows?.map((r) => ({
      id: r.id, title: r.title, description: r.description, dueOn: r.due_on, status: r.status, origin: r.origin,
      house: r.house_key, unitName: r.unit_name, delivered: r.delivered, approved: r.approved, canManage: r.can_manage,
      points: r.points, pointsEditable: r.points_editable,
    })) ?? null
  );
}

const queued = z.object({
  profile_id: z.string(), display_name_enc: z.string().nullable(), status: response, refusal_reason: z.string().nullable(),
  delivered_at: z.string().nullable(), approved_at: z.string().nullable(), can_approve: z.boolean(), can_return: z.boolean(),
});

export type QueuedResponse = { personId: string; name: string | null; status: ResponseStatus; refusalReason: string | null; canApprove: boolean; canReturn: boolean };

export async function readActivityQueue(client: HouseClient, activityId: string, decrypt: Decrypt): Promise<QueuedResponse[] | null> {
  const rows = await read(client, "activity_queue", { p_activity: activityId }, queued);
  if (!rows) return null;
  return Promise.all(
    rows.map(async (r) => ({
      personId: r.profile_id, name: await nameOf(r.display_name_enc, r.profile_id, decrypt), status: r.status,
      refusalReason: r.refusal_reason, canApprove: r.can_approve, canReturn: r.can_return,
    })),
  );
}

export type ActivityError = "forbidden" | "invalid" | "failed";

function activityError(error: unknown): ActivityError {
  const code = (error as { code?: unknown }).code;
  return code === "42501" ? "forbidden" : code === "22023" ? "invalid" : "failed";
}

export async function runActivityCall(client: HouseClient, call: ActivityCall): Promise<{ ok: true } | { ok: false; error: ActivityError }> {
  const { data, error } = await client.rpc(call.rpc, call.args);
  if (error) return { ok: false, error: activityError(error) };
  if (!call.networks) return { ok: true };
  // Publicar pedindo os links das redes (#742): o pedido vai logo depois de criar. Se ele falha, a atividade recém-criada
  // é cancelada, para nada ficar publicado sem as redes que o líder marcou.
  const id = z.string().safeParse(data);
  if (!id.success) return { ok: false, error: "failed" };
  const asked = await client.rpc("set_activity_link_check", { p_activity: id.data, p_networks: call.networks });
  if (!asked.error) return { ok: true };
  await client.rpc("cancel_activity", { p_activity: id.data });
  return { ok: false, error: activityError(asked.error) };
}

const courseRow = z.object({
  id: z.string(), unit_id: z.string(), unit_name: z.string(), house_key: z.string().nullable(), title: z.string(), description: z.string().nullable(),
  due_on: z.string(), status, format: z.enum(["video", "online", "in_person"]), audience: z.enum(["house", "unit", "state", "national"]),
  url: z.string().nullable(), place: z.string().nullable(), starts_at: z.string().nullable(), ends_at: z.string().nullable(),
  required: z.boolean(), response_status: response.nullable(), can_edit: z.boolean(),
  points: z.number(), badge_name: z.string().nullable(), points_editable: z.boolean(),
});

/** Os cursos de "Minha casa" (#740): os que alcançam a pessoa, os que já respondeu e os que edita. O link já vem na janela. */
export async function readHouseCourses(client: HouseClient): Promise<Course[] | null> {
  const rows = await read(client, "house_courses", {}, courseRow);
  return (
    rows?.map((r) => ({
      id: r.id, unitId: r.unit_id, unitName: r.unit_name, house: r.house_key, title: r.title, description: r.description, dueOn: r.due_on,
      status: r.status, format: r.format, audience: r.audience, url: r.url, place: r.place, startsAt: r.starts_at, endsAt: r.ends_at,
      required: r.required, response: r.response_status, canEdit: r.can_edit,
      points: r.points, badgeName: r.badge_name, pointsEditable: r.points_editable,
    })) ?? null
  );
}
