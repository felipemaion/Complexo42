// Mapa do estado no servidor (#541): a leitura das áreas de todas as regiões, dos municípios e dos distritos da capital,
// e a prévia ou gravação pelo `set_state_coverage`, com o nome das equipes mistas.
import { describe, expect, it } from "vitest";
import { readStateMap, runStateCoverage } from "./state-coverage";
import type { RegionsClient } from "./regions";

const STATE = "5f0c8a1e-2b3d-4c5e-8f9a-0b1c2d3e4f5a";
const NORTH = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
const EAST = "2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e";
const TEAM = "6a1d9b2f-3c4e-4d6f-9a0b-1c2d3e4f5a6b";
const VERSION = "0123456789abcdef0123456789abcdef";

type Read = { table: string; filters: unknown[][] };

/** Cliente falso: cada tabela responde o que o teste mandou; o rpc devolve `rpc`. */
function fakeClient(tables: Record<string, unknown>, rpc: { data: unknown; error: unknown } = { data: null, error: null }) {
  const reads: Read[] = [];
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const client = {
    rpc: async (fn: string, args: Record<string, unknown>) => (calls.push({ fn, args }), rpc),
    from: (table: string) => ({
      select: () => {
        const read: Read = { table, filters: [] };
        reads.push(read);
        const chain = {
          eq: (...args: unknown[]) => (read.filters.push(["eq", ...args]), chain),
          in: (...args: unknown[]) => (read.filters.push(["in", ...args]), chain),
          is: (...args: unknown[]) => (read.filters.push(["is", ...args]), chain),
          order: (...args: unknown[]) => (read.filters.push(["order", ...args]), chain),
          then: (resolve: (value: unknown) => unknown) => resolve({ data: tables[table] ?? [], error: null }),
        };
        return chain;
      },
    }),
  };
  return { client: client as unknown as RegionsClient, reads, calls };
}

const request = { stateId: STATE, regions: { [NORTH]: { municipalities: [3518800], districts: [] } }, decisions: {}, version: VERSION };
const summary = {
  regions: [{ unit: NORTH, areas: 1 }],
  members_moved: 2,
  members_to_state: 0,
  teams_moved: 0,
  moved_teams: [],
  mixed_teams: [{ team: TEAM, decision_required: true, targets: [STATE, NORTH] }],
  region_members: [{ unit: NORTH, members: 2 }],
  version: VERSION,
};

describe("runStateCoverage", () => {
  it("prévia: um pedido só para o estado, com p_dry_run, e o nome das equipes mistas", async () => {
    const { client, calls } = fakeClient({ units: [{ id: TEAM, name: "Equipe Exemplo" }] }, { data: summary, error: null });
    const result = await runStateCoverage(client, request, true);
    expect(calls).toEqual([
      { fn: "set_state_coverage", args: { p_state: STATE, p_regions: request.regions, p_expected_version: VERSION, p_team_decisions: {}, p_dry_run: true } },
    ]);
    expect(result).toEqual({ ok: true, summary, teams: { [TEAM]: "Equipe Exemplo" } });
  });

  it("área em duas regiões (PT422) → invalid_area; sem escopo (42501) → forbidden", async () => {
    const duplicated = fakeClient({}, { data: null, error: { code: "PT422", message: "coverage_area_duplicated" } });
    expect(await runStateCoverage(duplicated.client, request, false)).toEqual({ ok: false, error: "invalid_area" });
    const forbidden = fakeClient({}, { data: null, error: { code: "42501", message: "forbidden" } });
    expect(await runStateCoverage(forbidden.client, request, false)).toEqual({ ok: false, error: "forbidden" });
  });

  it("município inteiro com distrito dele (PT422 coverage_area_overlap) → invalid_area", async () => {
    const { client } = fakeClient({}, { data: null, error: { code: "PT422", message: "coverage_area_overlap" } });
    expect(await runStateCoverage(client, request, false)).toEqual({ ok: false, error: "invalid_area" });
  });

  it("Salvar: o resumo vem sem region_members (só a prévia o calcula, #536)", async () => {
    const saved: Record<string, unknown> = { ...summary };
    delete saved.region_members;
    const { client } = fakeClient({ units: [{ id: TEAM, name: "Equipe Exemplo" }] }, { data: saved, error: null });
    expect(await runStateCoverage(client, request, false)).toEqual({ ok: true, summary: saved, teams: { [TEAM]: "Equipe Exemplo" } });
  });

  it("base velha (PT409 coverage_stale) → outdated", async () => {
    const { client } = fakeClient({}, { data: null, error: { code: "PT409", message: "coverage_stale" } });
    expect(await runStateCoverage(client, request, false)).toEqual({ ok: false, error: "outdated" });
  });

  it("resumo fora do formato → failed", async () => {
    const { client } = fakeClient({}, { data: { areas: 1 }, error: null });
    expect(await runStateCoverage(client, request, true)).toEqual({ ok: false, error: "failed" });
  });
});

describe("readStateMap", () => {
  it("estado com mapa: municípios, distritos da capital e as áreas de cada região", async () => {
    const { client, reads, calls } = fakeClient({
      units: [{ state_code: "SP" }],
      municipalities: [{ code: 3518800, name: "Guarulhos" }],
      districts: [{ code: 355030801, name: "Água Rasa" }],
      unit_coverage: [
        { unit_id: NORTH, municipality_code: 3518800, district_code: null },
        { unit_id: EAST, municipality_code: 3550308, district_code: 355030801 },
      ],
      role_assignments: [
        { unit_id: NORTH, profile_id: "p1" },
        { unit_id: NORTH, profile_id: "p2" },
      ],
      profiles: [
        { id: "p1", display_name_enc: "enc:Ana" },
        { id: "p2", display_name_enc: null },
      ],
    }, { data: VERSION, error: null });
    const decrypt = async (value: string) => value.replace("enc:", "");
    const map = await readStateMap(client, STATE, [NORTH, EAST], decrypt);
    expect(map).toEqual({
      uf: "SP",
      municipalities: [{ code: 3518800, name: "Guarulhos" }],
      capital: { code: 3550308, districts: [{ code: 355030801, name: "Água Rasa" }] },
      regions: [
        { id: NORTH, municipalities: [3518800], districts: [] },
        { id: EAST, municipalities: [], districts: [355030801] },
      ],
      // Quem coordena cada região, lido pela RLS como na tela da região: só o nome (nulo: sem nome no perfil).
      coordinators: { [NORTH]: ["Ana", null], [EAST]: [] },
      version: VERSION,
    });
    expect(reads.find((read) => read.table === "role_assignments")?.filters).toEqual([
      ["in", "unit_id", [NORTH, EAST]],
      ["eq", "role", "manager"],
      ["is", "revoked_at", null],
      // Ordem estável: quem foi nomeado primeiro aparece primeiro (e os "+N" são os mais recentes).
      ["order", "granted_at", { ascending: true }],
    ]);
    expect(calls).toEqual([{ fn: "state_coverage_version", args: { p_state: STATE } }]);
    expect(reads.find((read) => read.table === "unit_coverage")?.filters).toEqual([["in", "unit_id", [NORTH, EAST]]]);
  });

  it("estado sem mapa desenhado: nulo, e a tela fica só com a lista", async () => {
    const { client, reads } = fakeClient({ units: [{ state_code: "PR" }] });
    expect(await readStateMap(client, STATE, [NORTH])).toBeNull();
    expect(reads.map((read) => read.table)).toEqual(["units"]);
  });
});
