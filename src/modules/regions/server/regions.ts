// Tela das regiões no servidor (#528, ADR 0020). Tudo com o cliente do JWT de quem está logado (R14): a criação é
// `create_region`, que recusa (42501) quem não é gestor do estado ou acima; as listas são o que a RLS devolve. Só o código
// curto do erro sobe, nunca a mensagem (R11).
import "server-only";
import { z } from "zod";
import type { HouseClient } from "@/modules/houses";
import { withDbDigest } from "@/server/db-error";
import { coverageStates, type CreateRegionError, type StateUnit } from "../domain/regions";

export type RegionsClient = HouseClient;
export type RegionItem = { id: string; name: string };
export type RegionsScreen = { states: StateUnit[]; state: StateUnit | null; regions: RegionItem[]; region: RegionItem | null };

const managerRows = z.array(z.object({ unit: z.object({ path: z.string() }) }));
const stateRows = z.array(z.object({ id: z.string(), name: z.string(), path: z.string() }));
const regionRows = z.array(z.object({ id: z.string(), name: z.string() }));

/** Lê e confere o formato; erro do banco ou formato inesperado é falha visível (nunca lista vazia silenciosa). */
export async function rows<T>(query: PromiseLike<{ data: unknown; error: unknown }>, schema: z.ZodType<T>, what: string): Promise<T> {
  const { data, error } = await query;
  if (error) throw withDbDigest(new Error(`regions_read_failed:${what}`), error);
  const parsed = schema.safeParse(data ?? []);
  if (!parsed.success) throw new Error(`regions_read_failed:${what}:shape`);
  return parsed.data;
}

/**
 * Os estados que a pessoa redesenha (onde é gestora, ou abaixo), o estado escolhido (o único, se só há um) e as suas
 * regiões ativas. Os filtros são conforto (R15): o banco recusa quem não pode.
 */
export async function readRegionsScreen(
  client: RegionsClient,
  userId: string,
  params: { stateId?: unknown; regionId?: unknown },
): Promise<RegionsScreen> {
  const me = z.guid().parse(userId);
  const [mine, allStates] = await Promise.all([
    rows(
      client.from("role_assignments").select("unit:units!inner(path)").eq("profile_id", me).eq("role", "manager").is("revoked_at", null),
      managerRows,
      "own_roles",
    ),
    rows(client.from("units").select("id,name,path").not("state_code", "is", null).eq("status", "active").order("name", { ascending: true }), stateRows, "states"),
  ]);
  const states = coverageStates(allStates, mine.map((row) => row.unit.path));
  const state = states.find((item) => item.id === params.stateId) ?? (states.length === 1 ? states[0] : null);
  if (!state) return { states, state: null, regions: [], region: null };
  const regions = await rows(
    client
      .from("units")
      .select("id,name,unit_types!inner(is_team)")
      .eq("parent_id", state.id)
      .eq("status", "active")
      .eq("unit_types.is_team", "false")
      .order("name", { ascending: true }),
    regionRows,
    "regions",
  );
  const list = regions.map(({ id, name }) => ({ id, name }));
  return { states, state, regions: list, region: list.find((item) => item.id === params.regionId) ?? null };
}

/**
 * Cria a região abaixo do estado. 42501 → forbidden; PT422 `region_name_invalid` → invalid_name; PT409
 * `region_name_taken` (outra região do estado com o mesmo nome, #536) → name_taken. O outro PT422
 * (`region_parent_invalid`: o estado foi arquivado entre a leitura e o envio) é `failed`, não "nome inválido".
 */
export async function createRegion(
  client: RegionsClient,
  request: { stateId: string; name: string },
): Promise<{ ok: true; id: string } | { ok: false; error: CreateRegionError }> {
  const { data, error } = await client.rpc("create_region", { p_state: request.stateId, p_name: request.name });
  if (error) {
    const { code, message } = typeof error === "object" && error !== null ? (error as { code?: unknown; message?: unknown }) : {};
    if (code === "42501") return { ok: false, error: "forbidden" };
    if (code === "PT409" && message === "region_name_taken") return { ok: false, error: "name_taken" };
    return { ok: false, error: code === "PT422" && message === "region_name_invalid" ? "invalid_name" : "failed" };
  }
  const id = z.guid().safeParse(data);
  return id.success ? { ok: true, id: id.data } : { ok: false, error: "failed" };
}
