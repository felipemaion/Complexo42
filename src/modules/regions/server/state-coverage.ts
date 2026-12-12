// Mapa do estado no servidor (#541). Tudo com o cliente do JWT de quem está logado (R14): o que a RLS devolve e
// `set_state_coverage`, que recusa quem não pode mudar a área de alguma região do pedido. Só o código curto do erro sobe (R11).
import "server-only";
import { z } from "zod";
import { lookupOwn } from "@/lib/lookup-own";
import type { Place } from "../domain/coverage";
import {
  STATE_CAPITALS,
  stateCoverageErrorOf,
  stateCoverageSummarySchema,
  type RegionCoverage,
  type StateCoverageRequest,
  type StateCoverageResult,
} from "../domain/state-coverage";
import { decryptField } from "@/server/crypto";
import { readNameMap, teamNames } from "./coverage";
import { rows, type RegionsClient } from "./regions";

export type StateMap = {
  uf: string;
  municipalities: Place[];
  capital: { code: number; districts: Place[] };
  regions: RegionCoverage[];
  /** Quem coordena cada região (o papel manager nela), lido pela RLS como na tela da região: só o nome; nulo, sem nome. */
  coordinators: Record<string, (string | null)[]>;
  /** A versão da cobertura do estado, que o Salvar devolve ao banco. */
  version: string;
};

const places = z.array(z.object({ code: z.number().int(), name: z.string() }));
const holderRows = z.array(z.object({ unit_id: z.string(), profile_id: z.string() }));
const stateCode = z.tuple([z.object({ state_code: z.string() })]);
const coverageRows = z.array(
  z.object({ unit_id: z.string(), municipality_code: z.number().int(), district_code: z.number().int().nullable() }),
);

/**
 * Os municípios do estado, os distritos da capital, as áreas de cada região e a versão da cobertura. Estado sem mapa
 * desenhado: nulo. A versão é lida antes das áreas: se o estado mudar entre as duas leituras, a versão é a velha e o
 * Salvar é recusado (nunca o contrário, áreas velhas com a versão nova).
 */
export async function readStateMap(
  client: RegionsClient,
  stateId: string,
  regionIds: readonly string[],
  decrypt: typeof decryptField = decryptField,
): Promise<StateMap | null> {
  const [{ state_code }] = await rows(client.from("units").select("state_code").eq("id", stateId), stateCode, "state_code");
  const capital = lookupOwn(STATE_CAPITALS, state_code);
  if (capital === undefined) return null;
  const { data: version, error } = await client.rpc("state_coverage_version", { p_state: stateId });
  if (error || typeof version !== "string") throw new Error("state_coverage_version");
  const [municipalities, districts, covered, holders] = await Promise.all([
    rows(client.from("municipalities").select("code,name").eq("state_code", state_code).order("name", { ascending: true }), places, "municipalities"),
    rows(client.from("districts").select("code,name").eq("municipality_code", String(capital)).order("name", { ascending: true }), places, "districts"),
    regionIds.length === 0
      ? Promise.resolve([])
      : rows(client.from("unit_coverage").select("unit_id,municipality_code,district_code").in("unit_id", [...regionIds]), coverageRows, "coverage"),
    regionIds.length === 0
      ? Promise.resolve([])
      : rows(
          client
            .from("role_assignments")
            .select("unit_id,profile_id")
            .in("unit_id", [...regionIds])
            .eq("role", "manager")
            .is("revoked_at", null)
            // Ordem estável: quem foi nomeado primeiro aparece primeiro.
            .order("granted_at", { ascending: true }),
          holderRows,
          "coordinators",
        ),
  ]);
  const names = await readNameMap(client, holders.map((row) => row.profile_id), decrypt);
  const coordinators = Object.fromEntries(
    regionIds.map((id) => [id, holders.filter((row) => row.unit_id === id).map((row) => names.get(row.profile_id) ?? null)]),
  );
  const regions = regionIds.map((id) => {
    const mine = covered.filter((row) => row.unit_id === id);
    return {
      id,
      municipalities: mine.flatMap((row) => (row.district_code === null ? [row.municipality_code] : [])),
      districts: mine.flatMap((row) => (row.district_code === null ? [] : [row.district_code])),
    };
  });
  return { uf: state_code, municipalities, capital: { code: capital, districts }, regions, coordinators, version };
}

/** Prévia (`p_dry_run`, nada fica gravado) ou gravação de todas as regiões numa transação. */
export async function runStateCoverage(client: RegionsClient, request: StateCoverageRequest, dryRun: boolean): Promise<StateCoverageResult> {
  const { data, error } = await client.rpc("set_state_coverage", {
    p_state: request.stateId,
    p_regions: request.regions,
    p_expected_version: request.version,
    p_team_decisions: request.decisions,
    p_dry_run: dryRun,
  });
  if (error) return { ok: false, error: stateCoverageErrorOf(typeof error === "object" && error !== null ? error : {}) };
  const summary = stateCoverageSummarySchema.safeParse(data);
  if (!summary.success) return { ok: false, error: "failed" };
  const { mixed_teams, moved_teams } = summary.data;
  return { ok: true, summary: summary.data, teams: await teamNames(client, [...mixed_teams, ...moved_teams]) };
}
