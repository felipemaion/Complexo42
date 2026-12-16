// Mapa dos membros no servidor (#24). O cliente com o JWT de quem está logado chama `member_map`, que decide quem pode
// (monitor ou gestor ativo) e devolve só a faixa de cada área; os nomes vêm das tabelas públicas de referência. Nada de
// número exato passa por aqui, nem no log.
import "server-only";
import { z } from "zod";
import type { HouseClient } from "@/modules/houses";
import { parseBand, type MapBand } from "../domain/bands";

export type MapKind = "rmsp" | "sp";
export type MapArea = { code: number; name: string; band: MapBand | null };
export type MapResult = { ok: true; areas: MapArea[] } | { ok: false; error: "forbidden" | "failed" };

const bandRows = z.array(z.object({ area_code: z.number().int(), band: z.string() }));
const nameRows = z.array(z.object({ code: z.number().int(), name: z.string() }));

export async function readMemberMap(client: HouseClient, map: MapKind, unitId?: string): Promise<MapResult> {
  if (unitId !== undefined && !z.guid().safeParse(unitId).success) return { ok: false, error: "failed" };
  const names = map === "rmsp"
    ? client.from("municipalities").select("code, name").eq("metro_region", "rmsp")
    : client.from("districts").select("code, name").eq("municipality_code", "3550308");
  const [bands, places] = await Promise.all([client.rpc("member_map", { p_map: map, ...(unitId && { p_unit: unitId }) }), names]);
  if (bands.error) {
    const code = (bands.error as { code?: unknown }).code;
    return { ok: false, error: code === "42501" ? "forbidden" : "failed" };
  }
  const rows = bandRows.safeParse(bands.data);
  const named = places.error ? null : nameRows.safeParse(places.data);
  if (!rows.success || !named?.success) return { ok: false, error: "failed" };
  const nameOf = new Map(named.data.map((r) => [r.code, r.name]));
  const areas = rows.data.map((r) => ({ code: r.area_code, name: nameOf.get(r.area_code) ?? String(r.area_code), band: parseBand(r.band) }));
  return { ok: true, areas: areas.sort((a, b) => a.name.localeCompare(b.name, "pt-BR")) };
}
