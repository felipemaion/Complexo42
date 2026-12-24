// Leituras e a correção dos pontos (#32). Cliente com o JWT de quem está logado (R14): cada função do banco decide.
import "server-only";
import { z } from "zod";
import type { HouseClient } from "@/modules/houses";
import { adjustReasons, type Adjustment, type HousePoints, type PointEntry } from "../domain/points";

/** `partial`: só alguns lançamentos (os da casa que lidera ou os que pode corrigir). `failed`: não deu para saber. */
export type PointsAccess = "own" | "full" | "partial" | "none" | "failed";

export const pointsPageSize = 50;

const entryRow = z.object({
  id: z.number(), points: z.number(), reason: z.enum(["activity", "course", "team_task", "adjustment"]), elective: z.boolean(), house_key: z.string().nullable(),
  title: z.string().nullable(), adjustment_reason: z.enum(adjustReasons).nullable(), can_adjust: z.boolean(), created_at: z.string(), remaining: z.number().nullable(),
});
const houseRow = z.object({ house_key: z.string().nullable(), points: z.number(), elective_points: z.number() });

export async function readPointsAccess(client: HouseClient, person: string): Promise<PointsAccess> {
  const { data, error } = await client.rpc("points_access", { p_person: person });
  if (error) return "failed";
  if (data === null) return "none";
  const parsed = z.enum(["own", "full", "partial"]).safeParse(data);
  return parsed.success ? parsed.data : "failed";
}

/** O extrato, do mais novo ao mais antigo. `older`: o `antes` da página seguinte, ou nulo na última. */
export async function readPersonPoints(
  client: HouseClient,
  person: string,
  before: number | null = null,
  size = pointsPageSize,
): Promise<{ entries: PointEntry[]; older: number | null } | null> {
  const { data, error } = await client.rpc("person_points", { p_person: person, p_before: before, p_limit: size + 1 });
  const parsed = error ? null : z.array(entryRow).safeParse(data ?? []);
  if (!parsed?.success) return null;
  const entries = parsed.data.slice(0, size).map((r) => ({
    id: r.id, points: r.points, reason: r.reason, elective: r.elective, house: r.house_key, title: r.title,
    adjustmentReason: r.adjustment_reason, canAdjust: r.can_adjust, createdAt: r.created_at, remaining: r.remaining,
  }));
  return { entries, older: parsed.data.length > size ? (entries.at(-1)?.id ?? null) : null };
}

export async function readPointsByHouse(client: HouseClient, person: string): Promise<HousePoints[] | null> {
  const { data, error } = await client.rpc("person_points_by_house", { p_person: person });
  const parsed = error ? null : z.array(houseRow).safeParse(data ?? []);
  return parsed?.success ? parsed.data.map((r) => ({ house: r.house_key, points: r.points, elective: r.elective_points })) : null;
}

export type AdjustError = "forbidden" | "invalid" | "failed";

export async function adjustPoints(client: HouseClient, input: Adjustment): Promise<{ ok: true } | { ok: false; error: AdjustError }> {
  const { error } = await client.rpc("adjust_points", { p_entry: input.entry, p_points: input.points, p_reason: input.reason });
  if (!error) return { ok: true };
  const code = (error as { code?: unknown }).code;
  return { ok: false, error: code === "42501" ? "forbidden" : code === "22023" ? "invalid" : "failed" };
}
