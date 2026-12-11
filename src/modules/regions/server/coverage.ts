// Áreas da região no servidor (#528, ADR 0020). Tudo com o cliente do JWT de quem está logado (R14): o que a RLS
// devolve e `set_region_coverage`, que recusa quem não é gestor do estado ou acima. Só o código curto do erro sobe (R11).
import "server-only";
import { z } from "zod";
import { decryptField } from "@/server/crypto";
import {
  coverageErrorOf,
  type AreaOwner,
  coverageSummarySchema,
  type Coverage,
  type CoverageRequest,
  type CoverageResult,
  type Place,
} from "../domain/coverage";
import { rows, type RegionsClient } from "./regions";

type Decrypt = typeof decryptField;
export type RegionArea = { municipalities: Place[]; coverage: Coverage; coveredDistricts: Place[]; coordinators: (string | null)[] };

const places = z.array(z.object({ code: z.number().int(), name: z.string() }));
const stateCode = z.tuple([z.object({ state_code: z.string() })]);
const coverageRows = z.array(z.object({ municipality_code: z.number().int(), district_code: z.number().int().nullable() }));
const holderRows = z.array(z.object({ profile_id: z.string() }));
const nameRows = z.array(z.object({ id: z.string(), display_name_enc: z.string().nullable() }));
const teamRows = z.array(z.object({ id: z.string(), name: z.string() }));

/**
 * Nome de cada perfil que a RLS devolve, decifrado no servidor (R13); ilegível ou sem nome: nulo, e a tela mostra
 * "sem nome". Só o nome: nunca e-mail.
 */
export async function readNameMap(client: RegionsClient, ids: readonly string[], decrypt: Decrypt): Promise<Map<string, string | null>> {
  if (ids.length === 0) return new Map();
  const found = await rows(client.from("profiles").select("id,display_name_enc").in("id", [...new Set(ids)]), nameRows, "profiles");
  const names = await Promise.all(
    found.map(async (row): Promise<[string, string | null]> => {
      if (row.display_name_enc === null) return [row.id, null];
      try {
        return [row.id, await decrypt(row.display_name_enc, { table: "profiles", column: "display_name_enc", rowId: row.id })];
      } catch {
        return [row.id, null];
      }
    }),
  );
  return new Map(names);
}

async function readNames(client: RegionsClient, ids: readonly string[], decrypt: Decrypt): Promise<(string | null)[]> {
  return [...(await readNameMap(client, ids, decrypt)).values()];
}

/** Os municípios do estado, as áreas marcadas na região (com o nome dos distritos) e quem já a coordena. */
export async function readRegionArea(client: RegionsClient, stateId: string, regionId: string, decrypt: Decrypt = decryptField): Promise<RegionArea> {
  const [[{ state_code }], covered, holders] = await Promise.all([
    rows(client.from("units").select("state_code").eq("id", stateId), stateCode, "state_code"),
    rows(client.from("unit_coverage").select("municipality_code,district_code").eq("unit_id", regionId), coverageRows, "coverage"),
    rows(
      client.from("role_assignments").select("profile_id").eq("unit_id", regionId).eq("role", "manager").is("revoked_at", null),
      holderRows,
      "coordinators",
    ),
  ]);
  const districts = covered.flatMap((row) => (row.district_code === null ? [] : [row.district_code]));
  const [municipalities, coveredDistricts, coordinators] = await Promise.all([
    rows(client.from("municipalities").select("code,name").eq("state_code", state_code).order("name", { ascending: true }), places, "municipalities"),
    districts.length === 0 ? Promise.resolve([]) : rows(client.from("districts").select("code,name").in("code", districts.map(String)), places, "districts"),
    readNames(client, holders.map((row) => row.profile_id), decrypt),
  ]);
  return {
    municipalities,
    coverage: { municipalities: covered.flatMap((row) => (row.district_code === null ? [row.municipality_code] : [])), districts },
    coveredDistricts,
    coordinators,
  };
}

const ownerRows = z.array(z.object({ unit_id: z.string(), municipality_code: z.number().int(), district_code: z.number().int().nullable() }));

/**
 * De quem é cada área hoje, entre as regiões pedidas (as do estado): a tela calcula quais perdem área no pedido (#574).
 * A RLS de `unit_coverage` já deixa quem coordena o estado ler; o mapa do estado faz a mesma leitura.
 */
export async function readAreaOwners(client: RegionsClient, regionIds: readonly string[]): Promise<AreaOwner[]> {
  if (regionIds.length === 0) return [];
  const found = await rows(client.from("unit_coverage").select("unit_id,municipality_code,district_code").in("unit_id", [...regionIds]), ownerRows, "coverage");
  return found.map((row) => ({ unit: row.unit_id, municipality: row.municipality_code, district: row.district_code }));
}

/** Os distritos de um município (para dividir a cidade entre regiões). */
export async function listDistricts(client: RegionsClient, municipality: number): Promise<Place[]> {
  const code = z.number().int().positive().parse(municipality);
  return rows(client.from("districts").select("code,name").eq("municipality_code", String(code)).order("name", { ascending: true }), places, "districts");
}

/** Prévia (`p_dry_run`, nada fica gravado) ou gravação. Volta o resumo e o nome das equipes mistas. */
export async function runCoverage(client: RegionsClient, request: CoverageRequest, dryRun: boolean): Promise<CoverageResult> {
  const { data, error } = await client.rpc("set_region_coverage", {
    p_region: request.regionId,
    p_municipalities: request.municipalities,
    p_districts: request.districts,
    p_team_decisions: request.decisions,
    p_dry_run: dryRun,
  });
  if (error) return { ok: false, error: coverageErrorOf(typeof error === "object" && error !== null ? error : {}) };
  const summary = coverageSummarySchema.safeParse(data);
  if (!summary.success) return { ok: false, error: "failed" };
  const { mixed_teams, moved_teams } = summary.data;
  return { ok: true, summary: summary.data, teams: await teamNames(client, [...mixed_teams, ...moved_teams]) };
}

/**
 * O nome das equipes do resumo (as mistas, para decidir, e as que mudam de unidade, #536), numa leitura só e sem
 * repetir id. A RLS filtra o que não é da área.
 */
export async function teamNames(client: RegionsClient, listed: readonly { team: string }[]): Promise<Record<string, string>> {
  const ids = [...new Set(listed.map((team) => team.team))];
  const teams = ids.length === 0 ? [] : await rows(client.from("units").select("id,name").in("id", ids), teamRows, "teams");
  return Object.fromEntries(teams.map((team) => [team.id, team.name]));
}
