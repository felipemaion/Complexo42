// Server actions da tela de regiões (#528): o próprio e-mail vira a mensagem de que a nacional nomeia (sem chamar o
// banco); o e-mail de outra pessoa segue neutro pelo `grant_role_by_email` com o papel de gestor na região; a recusa
// do banco vira "forbidden"; nenhum e-mail vai para o log. Criar região leva à região nova, só com ids na URL.
import { beforeEach, describe, expect, it, vi } from "vitest";

const ME = "0b6f2d4e-3c1a-4f8e-9d2b-7a5c6e1f0a93";
const STATE = "5f0c8a1e-2b3d-4c5e-8f9a-0b1c2d3e4f5a";
const REGION = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";

type Rpc = { fn: string; args: Record<string, unknown> };
const calls: Rpc[] = [];
let answer: { data: unknown; error: unknown } = { data: null, error: null };
const client = {
  auth: { getUser: async () => ({ data: { user: { id: ME, email: "Gestora@Exemplo.org" } }, error: null }) },
  rpc: async (fn: string, args: Record<string, unknown>) => (calls.push({ fn, args }), answer),
};
const logged: unknown[] = [];

class Redirected extends Error {}

vi.mock("@/server/auth/session", () => ({ requireUserClient: async () => ({ user: { id: ME }, client }) }));
vi.mock("@/modules/houses", () => ({ sessionHouseClient: async () => client }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Redirected(url);
  },
}));
vi.mock("@/server/log", () => ({
  log: {
    info: (...args: unknown[]) => logged.push(args),
    warn: (...args: unknown[]) => logged.push(args),
    error: (...args: unknown[]) => logged.push(args),
  },
}));

const {
  createRegionAction,
  nameRegionCoordinatorAction,
  previewCoverageAction,
  previewStateCoverageAction,
  saveCoverageAction,
  saveStateCoverageAction,
} = await import("./actions");

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

async function redirectOf(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (err) {
    if (err instanceof Redirected) return err.message;
    throw err;
  }
  throw new Error("sem redirect");
}

beforeEach(() => {
  calls.length = 0;
  logged.length = 0;
  answer = { data: null, error: null };
});

describe("nameRegionCoordinatorAction", () => {
  it("o próprio e-mail → self, sem chamar o banco", async () => {
    const state = await nameRegionCoordinatorAction({ status: "idle" }, form({ email: " gestora@exemplo.org", regiao: REGION }));
    expect(state).toEqual({ status: "error", error: "self" });
    expect(calls).toEqual([]);
  });

  it("e-mail de outra pessoa → papel de gestor na região, resposta neutra", async () => {
    const state = await nameRegionCoordinatorAction({ status: "idle" }, form({ email: "Outra@Exemplo.org", regiao: REGION }));
    expect(state).toEqual({ status: "done" });
    expect(calls).toEqual([{ fn: "grant_role_by_email", args: { p_email: "outra@exemplo.org", p_role: "manager", p_unit: REGION } }]);
  });

  it("recusa do banco (42501) → forbidden", async () => {
    answer = { data: null, error: { code: "42501", message: "x" } };
    const state = await nameRegionCoordinatorAction({ status: "idle" }, form({ email: "outra@exemplo.org", regiao: REGION }));
    expect(state).toEqual({ status: "error", error: "forbidden" });
  });

  it("erro inesperado → failed, loga só o código, sem o e-mail", async () => {
    answer = { data: null, error: { code: "XX000", message: "outra@exemplo.org" } };
    const state = await nameRegionCoordinatorAction({ status: "idle" }, form({ email: "outra@exemplo.org", regiao: REGION }));
    expect(state).toEqual({ status: "error", error: "failed" });
    expect(logged).toHaveLength(1);
    expect(JSON.stringify(logged)).not.toContain("exemplo.org");
  });

  it("e-mail inválido → invalid_email, sem chamar o banco", async () => {
    const state = await nameRegionCoordinatorAction({ status: "idle" }, form({ email: "sem-arroba", regiao: REGION }));
    expect(state).toEqual({ status: "error", error: "invalid_email" });
    expect(calls).toEqual([]);
  });
});

describe("createRegionAction", () => {
  it("cria e leva à região nova", async () => {
    answer = { data: REGION, error: null };
    const url = await redirectOf(() => createRegionAction(form({ estado: STATE, nome: " Região nova " })));
    expect(calls).toEqual([{ fn: "create_region", args: { p_state: STATE, p_name: "Região nova" } }]);
    expect(url).toBe(`/coordenacao/regioes?estado=${STATE}&regiao=${REGION}&criada=1`);
  });

  it("recusa do banco (42501) → volta ao estado com erro=forbidden", async () => {
    answer = { data: null, error: { code: "42501", message: "forbidden" } };
    const url = await redirectOf(() => createRegionAction(form({ estado: STATE, nome: "Região nova" })));
    expect(url).toBe(`/coordenacao/regioes?estado=${STATE}&erro=forbidden`);
  });

  it("PT422 do nome → invalid_name; PT422 do estado (arquivado no meio) → failed", async () => {
    answer = { data: null, error: { code: "PT422", message: "region_name_invalid" } };
    expect(await redirectOf(() => createRegionAction(form({ estado: STATE, nome: "Região nova" })))).toBe(
      `/coordenacao/regioes?estado=${STATE}&erro=invalid_name`,
    );
    answer = { data: null, error: { code: "PT422", message: "region_parent_invalid" } };
    expect(await redirectOf(() => createRegionAction(form({ estado: STATE, nome: "Região nova" })))).toBe(
      `/coordenacao/regioes?estado=${STATE}&erro=failed`,
    );
  });

  it("nome repetido no estado (PT409 region_name_taken) → erro=name_taken", async () => {
    answer = { data: null, error: { code: "PT409", message: "region_name_taken" } };
    expect(await redirectOf(() => createRegionAction(form({ estado: STATE, nome: "Região nova" })))).toBe(
      `/coordenacao/regioes?estado=${STATE}&erro=name_taken`,
    );
  });

  it("pedido sem estado → URL válida com erro=failed, sem chamar o banco", async () => {
    const url = await redirectOf(() => createRegionAction(form({ nome: "Região nova" })));
    expect(url).toBe("/coordenacao/regioes?erro=failed");
    expect(calls).toEqual([]);
  });

  it("nome curto → erro=invalid_name, sem chamar o banco", async () => {
    const url = await redirectOf(() => createRegionAction(form({ estado: STATE, nome: "x" })));
    expect(url).toBe(`/coordenacao/regioes?estado=${STATE}&erro=invalid_name`);
    expect(calls).toEqual([]);
  });
});

describe("áreas da região", () => {
  const request = { regionId: REGION, municipalities: [3550308], districts: [], decisions: {} };
  const summary = { areas: 1, members_moved: 0, members_to_state: 0, teams_moved: 0, moved_teams: [], mixed_teams: [], losing_units: [], region_members: [{ unit: REGION, members: 2 }] };

  it("prévia vai ao banco com p_dry_run", async () => {
    answer = { data: summary, error: null };
    expect(await previewCoverageAction(request)).toEqual({ ok: true, summary, teams: {} });
    expect(calls).toEqual([{ fn: "set_region_coverage", args: expect.objectContaining({ p_region: REGION, p_dry_run: true }) }]);
  });

  it("salvar sem decidir a equipe mista (PT409) → decision_required, sem log", async () => {
    answer = { data: null, error: { code: "PT409", message: "mixed_team_decision_required" } };
    expect(await saveCoverageAction(request)).toEqual({ ok: false, error: "decision_required" });
    expect(calls[0]?.args).toMatchObject({ p_dry_run: false });
    expect(logged).toEqual([]);
  });

  it("decisão fora das targets (PT422 team_decision_invalid) → invalid_decision, sem log", async () => {
    answer = { data: null, error: { code: "PT422", message: "team_decision_invalid" } };
    expect(await saveCoverageAction(request)).toEqual({ ok: false, error: "invalid_decision" });
    expect(logged).toEqual([]);
  });

  it("quem não coordena o estado (42501) → forbidden, na prévia e ao salvar", async () => {
    answer = { data: null, error: { code: "42501", message: "forbidden" } };
    expect(await previewCoverageAction(request)).toEqual({ ok: false, error: "forbidden" });
    expect(await saveCoverageAction(request)).toEqual({ ok: false, error: "forbidden" });
    expect(logged).toEqual([]);
  });

  it("pedido forjado → failed, sem chamar o banco", async () => {
    expect(await saveCoverageAction({ ...request, regionId: "x" })).toEqual({ ok: false, error: "failed" });
    expect(calls).toEqual([]);
  });
});

describe("mapa do estado", () => {
  const version = "0123456789abcdef0123456789abcdef";
  const request = { stateId: STATE, regions: { [REGION]: { municipalities: [3518800], districts: [] } }, decisions: {}, version };
  const summary = { regions: [{ unit: REGION, areas: 1 }], members_moved: 1, members_to_state: 0, teams_moved: 0, moved_teams: [], mixed_teams: [], region_members: [], version };

  it("prévia vai ao banco num pedido só para o estado, com p_dry_run", async () => {
    answer = { data: summary, error: null };
    expect(await previewStateCoverageAction(request)).toEqual({ ok: true, summary, teams: {} });
    expect(calls).toEqual([{ fn: "set_state_coverage", args: expect.objectContaining({ p_state: STATE, p_dry_run: true }) }]);
  });

  it("salvar grava (p_dry_run falso); a área repetida (PT422) vira invalid_area, sem log", async () => {
    answer = { data: summary, error: null };
    expect(await saveStateCoverageAction(request)).toMatchObject({ ok: true });
    expect(calls[0]?.args).toMatchObject({ p_dry_run: false });
    answer = { data: null, error: { code: "PT422", message: "coverage_area_duplicated" } };
    expect(await saveStateCoverageAction(request)).toEqual({ ok: false, error: "invalid_area" });
    expect(logged).toEqual([]);
  });

  it("coordenador regional (42501) → forbidden", async () => {
    answer = { data: null, error: { code: "42501", message: "forbidden" } };
    expect(await saveStateCoverageAction(request)).toEqual({ ok: false, error: "forbidden" });
  });

  it("base velha (PT409 coverage_stale) → outdated, com a versão da tela no pedido e sem log", async () => {
    answer = { data: null, error: { code: "PT409", message: "coverage_stale" } };
    expect(await saveStateCoverageAction(request)).toEqual({ ok: false, error: "outdated" });
    expect(calls[0]?.args).toMatchObject({ p_expected_version: version });
    expect(logged).toEqual([]);
  });

  it("pedido forjado ou sem região → failed, sem chamar o banco", async () => {
    expect(await saveStateCoverageAction({ ...request, regions: {} })).toEqual({ ok: false, error: "failed" });
    expect(await previewStateCoverageAction({ ...request, stateId: "x" })).toEqual({ ok: false, error: "failed" });
    expect(calls).toEqual([]);
  });

  it("erro inesperado do banco → failed e log só com o motivo", async () => {
    answer = { data: null, error: { code: "XX000", message: "boom" } };
    expect(await saveStateCoverageAction(request)).toEqual({ ok: false, error: "failed" });
    expect(logged).toEqual([["state_coverage_failed", { reason: "rpc", dryRun: false }]]);
  });
});
