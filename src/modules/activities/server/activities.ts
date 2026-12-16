// Leituras e escritas das atividades (#527). Cliente com o JWT de quem está logado (R14): cada função do banco decide.
import "server-only";
import { z } from "zod";
import type { HouseClient } from "@/modules/houses";
import type { Activity, ActivityCall, ActivityOrigin, ResponseStatus } from "../domain/activities";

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
});

export async function readMyActivities(client: HouseClient): Promise<Activity[] | null> {
  const rows = await read(client, "my_activities", {}, mine);
  return rows?.map((r) => ({ id: r.id, title: r.title, description: r.description, dueOn: r.due_on, status: r.status, origin: r.origin, individual: r.individual, response: r.response_status })) ?? null;
}

export type MemberActivity = {
  personId: string; activityId: string; title: string; dueOn: string; origin: ActivityOrigin; house: string | null; response: ResponseStatus | null;
};

const member = z.object({ profile_id: z.string(), activity_id: z.string(), title: z.string(), due_on: z.string(), origin, house_key: z.string().nullable(), response_status: response.nullable() });

/** As atividades dos membros atuais, para quem conduz a equipe (#704): o banco devolve vazio para os demais. */
export async function readTeamMemberActivities(client: HouseClient, teamId: string): Promise<MemberActivity[] | null> {
  const rows = await read(client, "team_member_activities", { p_team: teamId }, member);
  return rows?.map((r) => ({ personId: r.profile_id, activityId: r.activity_id, title: r.title, dueOn: r.due_on, origin: r.origin, house: r.house_key, response: r.response_status })) ?? null;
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
});

export type ManagedActivity = {
  id: string; title: string; description: string | null; dueOn: string; status: Activity["status"]; origin: ActivityOrigin;
  house: string | null; unitName: string; delivered: number; approved: number; canManage: boolean;
};

export async function readManagedActivities(client: HouseClient, activityId: string | null = null): Promise<ManagedActivity[] | null> {
  const rows = await read(client, "managed_activities", { p_activity: activityId }, managed);
  return (
    rows?.map((r) => ({
      id: r.id, title: r.title, description: r.description, dueOn: r.due_on, status: r.status, origin: r.origin,
      house: r.house_key, unitName: r.unit_name, delivered: r.delivered, approved: r.approved, canManage: r.can_manage,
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

export async function runActivityCall(client: HouseClient, call: ActivityCall): Promise<{ ok: true } | { ok: false; error: ActivityError }> {
  const { error } = await client.rpc(call.rpc, call.args);
  if (!error) return { ok: true };
  const code = (error as { code?: unknown }).code;
  return { ok: false, error: code === "42501" ? "forbidden" : code === "22023" ? "invalid" : "failed" };
}
