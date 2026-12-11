// Áreas da região no servidor (#528): a leitura da marcação e de quem coordena, e a prévia ou gravação pelo
// `set_region_coverage`, com o nome das equipes mistas.
import { describe, expect, it } from "vitest";
import { readAreaOwners, readRegionArea, runCoverage } from "./coverage";
import type { RegionsClient } from "./regions";

const STATE = "5f0c8a1e-2b3d-4c5e-8f9a-0b1c2d3e4f5a";
const REGION = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
const TEAM = "6a1d9b2f-3c4e-4d6f-9a0b-1c2d3e4f5a6b";
const MOVED = "7b2e0c3a-4d5f-4e7a-8b1c-2d3e4f5a6b7c";

type Read = { table: string; columns: string; filters: unknown[][] };

/** Cliente falso: cada tabela responde o que o teste mandou; o rpc devolve `rpc`. */
function fakeClient(tables: Record<string, unknown>, rpc: { data: unknown; error: unknown } = { data: null, error: null }) {
  const reads: Read[] = [];
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const client = {
    rpc: async (fn: string, args: Record<string, unknown>) => (calls.push({ fn, args }), rpc),
    from: (table: string) => ({
      select: (columns: string) => {
        const read: Read = { table, columns, filters: [] };
        reads.push(read);
        const chain = {
          eq: (...args: unknown[]) => (read.filters.push(["eq", ...args]), chain),
          in: (...args: unknown[]) => (read.filters.push(["in", ...args]), chain),
          is: (...args: unknown[]) => (read.filters.push(["is", ...args]), chain),
          order: () => chain,
          then: (resolve: (value: unknown) => unknown) => resolve({ data: tables[table] ?? [], error: null }),
        };
        return chain;
      },
    }),
  };
  return { client: client as unknown as RegionsClient, reads, calls };
}

const summary = {
  areas: 2,
  members_moved: 3,
  members_to_state: 1,
  teams_moved: 1,
  moved_teams: [{ team: MOVED, from: STATE, to: REGION }],
  mixed_teams: [{ team: TEAM, decision_required: true, targets: [STATE, REGION] }],
  region_members: [{ unit: STATE, members: 4 }, { unit: REGION, members: 7 }],
};

describe("runCoverage", () => {
  const request = { regionId: REGION, municipalities: [3550308], districts: [355030801], decisions: {} };

  it("prévia: chama o banco com p_dry_run e devolve o nome das equipes mistas", async () => {
    const { client, calls } = fakeClient({ units: [{ id: TEAM, name: "Equipe Leste" }] }, { data: summary, error: null });
    expect(await runCoverage(client, request, true)).toEqual({ ok: true, summary, teams: { [TEAM]: "Equipe Leste" } });
    expect(calls).toEqual([
      {
        fn: "set_region_coverage",
        args: { p_region: REGION, p_municipalities: [3550308], p_districts: [355030801], p_team_decisions: {}, p_dry_run: true },
      },
    ]);
  });

  it("o nome das equipes que mudam de unidade vem na mesma leitura das mistas, sem repetir id (#536)", async () => {
    const both = { ...summary, moved_teams: [...summary.moved_teams, { team: TEAM, from: REGION, to: STATE }] };
    const { client, reads } = fakeClient(
      { units: [{ id: TEAM, name: "Equipe Leste" }, { id: MOVED, name: "Equipe Oeste" }] },
      { data: both, error: null },
    );
    const result = await runCoverage(client, request, true);
    expect(result).toEqual({ ok: true, summary: both, teams: { [TEAM]: "Equipe Leste", [MOVED]: "Equipe Oeste" } });
    expect(reads).toEqual([{ table: "units", columns: "id,name", filters: [["in", "id", [TEAM, MOVED]]] }]);
  });

  it("equipe mista sem decisão (PT409) → decision_required", async () => {
    const { client } = fakeClient({}, { data: null, error: { code: "PT409", message: "mixed_team_decision_required" } });
    expect(await runCoverage(client, request, false)).toEqual({ ok: false, error: "decision_required" });
  });

  it("Salvar: o resumo vem sem region_members (só a prévia o calcula, #536)", async () => {
    const saved: Record<string, unknown> = { ...summary };
    delete saved.region_members;
    const { client } = fakeClient({ units: [{ id: TEAM, name: "Equipe Leste" }] }, { data: saved, error: null });
    expect(await runCoverage(client, request, false)).toEqual({ ok: true, summary: saved, teams: { [TEAM]: "Equipe Leste" } });
  });

  it("resumo fora do formato → failed", async () => {
    const { client } = fakeClient({}, { data: { areas: "x" }, error: null });
    expect(await runCoverage(client, request, true)).toEqual({ ok: false, error: "failed" });
  });
});

describe("readRegionArea", () => {
  it("separa municípios inteiros de distritos e lê quem coordena", async () => {
    const { client, reads } = fakeClient({
      units: [{ state_code: "SP" }],
      unit_coverage: [
        { municipality_code: 3547809, district_code: null },
        { municipality_code: 3550308, district_code: 355030801 },
      ],
      role_assignments: [{ profile_id: "p1" }, { profile_id: "p2" }],
      municipalities: [{ code: 3547809, name: "Santo André" }],
      districts: [{ code: 355030801, name: "Água Rasa" }],
      profiles: [
        { id: "p1", display_name_enc: "enc:Ana" },
        { id: "p2", display_name_enc: "quebrado" },
      ],
    });
    const decrypt = async (value: string) => {
      if (!value.startsWith("enc:")) throw new Error("decrypt");
      return value.slice(4);
    };
    const area = await readRegionArea(client, STATE, REGION, decrypt);
    expect(area).toEqual({
      municipalities: [{ code: 3547809, name: "Santo André" }],
      coverage: { municipalities: [3547809], districts: [355030801] },
      coveredDistricts: [{ code: 355030801, name: "Água Rasa" }],
      coordinators: ["Ana", null],
    });
    expect(reads.find((r) => r.table === "municipalities")?.filters).toEqual([["eq", "state_code", "SP"]]);
    expect(reads.find((r) => r.table === "role_assignments")?.filters).toEqual([
      ["eq", "unit_id", REGION],
      ["eq", "role", "manager"],
      ["is", "revoked_at", null],
    ]);
  });
});

describe("readAreaOwners", () => {
  it("lê, pela RLS, de quem é cada área das regiões pedidas (#574)", async () => {
    const { client, reads } = fakeClient({
      unit_coverage: [
        { unit_id: REGION, municipality_code: 4109609, district_code: null },
        { unit_id: MOVED, municipality_code: 4106902, district_code: 410690205 },
      ],
    });
    expect(await readAreaOwners(client, [REGION, MOVED])).toEqual([
      { unit: REGION, municipality: 4109609, district: null },
      { unit: MOVED, municipality: 4106902, district: 410690205 },
    ]);
    expect(reads).toEqual([{ table: "unit_coverage", columns: "unit_id,municipality_code,district_code", filters: [["in", "unit_id", [REGION, MOVED]]] }]);
  });

  it("sem regiões, não lê nada", async () => {
    const { client, reads } = fakeClient({});
    expect(await readAreaOwners(client, [])).toEqual([]);
    expect(reads).toEqual([]);
  });
});
