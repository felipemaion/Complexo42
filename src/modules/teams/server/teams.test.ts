import { describe, expect, it } from "vitest";
import type { HouseClient } from "@/modules/houses";
import { teamMaxMembers } from "../domain/team-form";
import {
  addTeamMembers,
  archiveTeam,
  createTeam,
  readManagedTeams,
  readManagerPaths,
  readTeam,
  readTeamRoles,
  removeTeamMember,
  setTeamLead,
  setTeamSpokesperson,
} from "./teams";

const PARENT = "11111111-1111-4111-8111-111111111111";
const TEAM = "22222222-2222-4222-8222-222222222222";
const P1 = "33333333-3333-4333-8333-333333333333";
const P2 = "44444444-4444-4444-8444-444444444444";
const ME = "99999999-9999-4999-8999-999999999999";
const TEAM_TYPE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const STATE_TYPE = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

type HouseQuery = ReturnType<ReturnType<HouseClient["from"]>["select"]>;
type Reply = { data?: unknown; error?: unknown };
function fake(tables: Record<string, Reply> = {}, rpc: Reply = {}) {
  const rpcCalls: { fn: string; args: Record<string, unknown> }[] = [];
  const reads: { table: string; columns: string; filters: unknown[][] }[] = [];
  const client: HouseClient = {
    rpc: async (fn, args) => (rpcCalls.push({ fn, args }), { data: rpc.data ?? null, error: rpc.error ?? null }),
    from: (table) => ({
      select: (columns) => {
        const filters: unknown[][] = [];
        reads.push({ table, columns, filters });
        const reply = { data: tables[table]?.data ?? null, error: tables[table]?.error ?? null };
        const query: HouseQuery = {
          eq: (...a) => (filters.push(["eq", ...a]), query),
          is: (...a) => (filters.push(["is", ...a]), query),
          not: (...a) => (filters.push(["not", ...a]), query),
          neq: (...a) => (filters.push(["neq", ...a]), query),
          in: (...a) => (filters.push(["in", ...a]), query),
          order: (...a) => (filters.push(["order", ...a]), query),
          // Fora do tipo enxuto: a leitura paginada pede pedaços da mesma resposta.
          ...({ range: async (from: number, to: number) => ({ ...reply, data: Array.isArray(reply.data) ? reply.data.slice(from, to + 1) : reply.data }) } as object),
          limit: (...a) => (filters.push(["limit", ...a]), query),
          maybeSingle: async () => reply,
          // oxlint-disable-next-line unicorn/no-thenable
          then: (resolve, reject) => Promise.resolve(reply).then(resolve, reject),
        };
        return query;
      },
    }),
  };
  return { client, rpcCalls, reads };
}

const errorCases = [
  ["42501", "forbidden"],
  ["22023", "invalid"],
  ["P0002", "not_member"],
  ["XX000", "failed"],
] as const;

describe("createTeam", () => {
  it("chama create_team e devolve o id", async () => {
    const f = fake({}, { data: TEAM });
    expect(await createTeam(f.client, { parentId: PARENT, name: "Equipe Norte" })).toEqual({ ok: true, id: TEAM });
    expect(f.rpcCalls).toEqual([{ fn: "create_team", args: { p_parent: PARENT, p_name: "Equipe Norte" } }]);
  });

  it("entrada inválida nem chega ao banco", async () => {
    const f = fake();
    expect(await createTeam(f.client, { parentId: "x", name: "Equipe Azul" })).toEqual({ ok: false, error: "invalid" });
    expect(f.rpcCalls).toEqual([]);
  });

  it.each(errorCases)("erro %s do banco vira %s, sem a mensagem", async (code, error) => {
    const f = fake({}, { error: { code, message: "segredo do banco" } });
    expect(await createTeam(f.client, { parentId: PARENT, name: "Equipe Azul" })).toEqual({ ok: false, error });
  });

  it("resposta sem id é falha", async () => {
    expect(await createTeam(fake({}, { data: "x" }).client, { parentId: PARENT, name: "Equipe Azul" })).toEqual({ ok: false, error: "failed" });
  });
});

describe("addTeamMembers", () => {
  it("separa quem entrou de quem o banco recusou", async () => {
    const f = fake({}, { data: [{ profile_id: P1, added: true }, { profile_id: P2, added: false }] });
    expect(await addTeamMembers(f.client, { teamId: TEAM, profileIds: [P1, P2] })).toEqual({ ok: true, added: [P1], refused: [P2] });
    expect(f.rpcCalls).toEqual([{ fn: "add_team_members", args: { p_team: TEAM, p_profiles: [P1, P2], p_max: 100 } }]);
  });

  it("passa o teto de membros ao banco; quem ficou de fora por ele volta como recusado (resposta parcial)", async () => {
    const f = fake({}, { data: [{ profile_id: P1, added: true }, { profile_id: P2, added: false }] });
    const result = await addTeamMembers(f.client, { teamId: TEAM, profileIds: [P1, P2] });
    expect(f.rpcCalls[0]?.args).toMatchObject({ p_max: teamMaxMembers });
    expect(result).toEqual({ ok: true, added: [P1], refused: [P2] });
  });

  it("id que o banco não respondeu conta como recusado (falha fechada)", async () => {
    const f = fake({}, { data: [{ profile_id: P1, added: true }] });
    expect(await addTeamMembers(f.client, { teamId: TEAM, profileIds: [P1, P2] })).toEqual({ ok: true, added: [P1], refused: [P2] });
  });

  it("lista vazia ou id inválido nem chega ao banco", async () => {
    const f = fake();
    expect(await addTeamMembers(f.client, { teamId: TEAM, profileIds: [] })).toEqual({ ok: false, error: "invalid" });
    expect(await addTeamMembers(f.client, { teamId: TEAM, profileIds: ["x"] })).toEqual({ ok: false, error: "invalid" });
    expect(f.rpcCalls).toEqual([]);
  });

  it("quem não gerencia a equipe recebe forbidden", async () => {
    const f = fake({}, { error: { code: "42501" } });
    expect(await addTeamMembers(f.client, { teamId: TEAM, profileIds: [P1] })).toEqual({ ok: false, error: "forbidden" });
  });
});

describe("removeTeamMember, setTeamLead e archiveTeam", () => {
  it("remove: chama remove_team_member e diz se a pessoa estava na equipe", async () => {
    const f = fake({}, { data: true });
    expect(await removeTeamMember(f.client, { teamId: TEAM, profileId: P1 })).toEqual({ ok: true, removed: true });
    expect(f.rpcCalls).toEqual([{ fn: "remove_team_member", args: { p_team: TEAM, p_profile: P1 } }]);
    expect(await removeTeamMember(fake({}, { data: false }).client, { teamId: TEAM, profileId: P1 })).toEqual({ ok: true, removed: false });
  });

  it("líder: define e tira (pessoa nula)", async () => {
    const f = fake();
    expect(await setTeamLead(f.client, { teamId: TEAM, profileId: P1 })).toEqual({ ok: true });
    expect(await setTeamLead(f.client, { teamId: TEAM, profileId: null })).toEqual({ ok: true });
    expect(f.rpcCalls.map((c) => c.args)).toEqual([
      { p_team: TEAM, p_profile: P1 },
      { p_team: TEAM, p_profile: null },
    ]);
  });

  it("líder fora da equipe volta como not_member", async () => {
    expect(await setTeamLead(fake({}, { error: { code: "P0002" } }).client, { teamId: TEAM, profileId: P1 })).toEqual({ ok: false, error: "not_member" });
  });

  it("arquivar: chama archive_team; equipe com membros (22023) volta como invalid", async () => {
    const f = fake();
    expect(await archiveTeam(f.client, { teamId: TEAM })).toEqual({ ok: true });
    expect(f.rpcCalls).toEqual([{ fn: "archive_team", args: { p_team: TEAM } }]);
    expect(await archiveTeam(fake({}, { error: { code: "22023" } }).client, { teamId: TEAM })).toEqual({ ok: false, error: "invalid" });
  });

  it.each([
    ["remove", (c: HouseClient) => removeTeamMember(c, { teamId: "x", profileId: P1 })],
    ["líder", (c: HouseClient) => setTeamLead(c, { teamId: TEAM, profileId: "x" })],
    ["arquivar", (c: HouseClient) => archiveTeam(c, { teamId: "x" })],
  ])("%s: id inválido nem chega ao banco", async (_label, run) => {
    const f = fake();
    expect(await run(f.client)).toEqual({ ok: false, error: "invalid" });
    expect(f.rpcCalls).toEqual([]);
  });
});

const unitTypes = { data: [{ id: TEAM_TYPE, is_team: true }, { id: STATE_TYPE, is_team: false }] };

describe("readManagedTeams", () => {
  const roles = { data: [{ role: "manager", unit: { id: PARENT, path: "br.sp", type: { key: "state" } } }] };
  const units = {
    data: [
      { id: PARENT, name: "São Paulo", path: "br.sp", parent_id: P2, type_id: STATE_TYPE, state_code: "SP" },
      { id: TEAM, name: "Equipe Norte", path: "br.sp.equipe_norte", parent_id: PARENT, type_id: TEAM_TYPE, state_code: null },
      { id: P1, name: "Outro estado", path: "br.rj", parent_id: P2, type_id: STATE_TYPE, state_code: "RJ" },
      { id: P2, name: "Equipe de fora", path: "br.rj.equipe", parent_id: P1, type_id: TEAM_TYPE, state_code: null },
    ],
  };

  it("lista só o que está no escopo: unidades-pai (não equipe) e equipes, com o nome do pai", async () => {
    const f = fake({ role_assignments: roles, unit_types: unitTypes, units });
    expect(await readManagedTeams(f.client, ME)).toEqual({
      parents: [{ id: PARENT, name: "São Paulo" }],
      teams: [{ id: TEAM, name: "Equipe Norte", path: "br.sp.equipe_norte", parentName: "São Paulo" }],
    });
    expect(f.reads[0]).toMatchObject({ table: "role_assignments", filters: expect.arrayContaining([["eq", "profile_id", ME], ["is", "revoked_at", null]]) });
    expect(f.reads.find((r) => r.table === "units")?.filters).toEqual(expect.arrayContaining([["eq", "status", "active"]]));
  });

  it("lê todas as unidades: acima de 1000 o PostgREST cortaria sem avisar (#677)", async () => {
    const many = Array.from({ length: 1500 }, (_, n) => ({ id: `t${n}`, name: `Equipe ${n}`, path: `br.sp.t${n}`, parent_id: PARENT, type_id: TEAM_TYPE, state_code: null }));
    const f = fake({ role_assignments: roles, unit_types: unitTypes, units: { data: [...units.data, ...many] } });
    expect((await readManagedTeams(f.client, ME)).teams).toHaveLength(1501);
  });

  it("monitor do estado não recebe o estado como pai (só o gestor cria equipe estadual, ADR 0020 §6)", async () => {
    const monitor = { data: [{ role: "monitor", unit: { id: PARENT, path: "br.sp", type: { key: "state" } } }] };
    const f = fake({ role_assignments: monitor, unit_types: unitTypes, units });
    expect((await readManagedTeams(f.client, ME)).parents).toEqual([]);
  });

  it("coordenador de casa da região: vê as equipes como monitor (#582); fora de região, nada", async () => {
    const asHouse = (key: string) => ({ data: [{ role: "house_coordinator", unit: { id: PARENT, path: "br.sp", type: { key } } }] });
    expect((await readManagedTeams(fake({ role_assignments: asHouse("region"), unit_types: unitTypes, units }).client, ME)).teams).not.toEqual([]);
    expect(await readManagedTeams(fake({ role_assignments: asHouse("state"), unit_types: unitTypes, units }).client, ME)).toEqual({ parents: [], teams: [] });
  });

  it("sem papel de monitor ou gestor, ou com erro de leitura: vazio (falha fechada)", async () => {
    expect(await readManagedTeams(fake({ role_assignments: { data: [] }, unit_types: unitTypes, units }).client, ME)).toEqual({ parents: [], teams: [] });
    expect(await readManagedTeams(fake({ role_assignments: roles, unit_types: unitTypes, units: { error: { code: "XX" } } }).client, ME)).toEqual({ parents: [], teams: [] });
  });
});

describe("readTeam", () => {
  const decrypt = async (value: string) => (value === "v1.quebrado" ? Promise.reject(new Error("falhou")) : `nome:${value}`);
  const tables = {
    units: { data: { id: TEAM, name: "Equipe Norte", path: "br.sp.equipe_norte", type_id: TEAM_TYPE, status: "active" } },
    unit_types: unitTypes,
    unit_members: { data: [{ profile_id: P1, member_role: "member" }, { profile_id: P2, member_role: "lead" }] },
    profiles: { data: [{ id: P1, display_name_enc: "v1.ana" }, { id: P2, display_name_enc: "v1.quebrado" }] },
  };

  it("devolve a equipe com o líder primeiro e o nome decifrado (nulo se não decifra)", async () => {
    expect(await readTeam(fake(tables).client, TEAM, decrypt)).toEqual({
      id: TEAM,
      name: "Equipe Norte",
      path: "br.sp.equipe_norte",
      members: [
        { profileId: P2, name: null, isLead: true },
        { profileId: P1, name: "nome:v1.ana", isLead: false },
      ],
    });
  });

  it("equipe arquivada, que não é equipe ou inexistente: nulo", async () => {
    expect(await readTeam(fake({ ...tables, units: { data: { ...tables.units.data, status: "archived" } } }).client, TEAM, decrypt)).toBeNull();
    expect(await readTeam(fake({ ...tables, units: { data: { ...tables.units.data, type_id: STATE_TYPE } } }).client, TEAM, decrypt)).toBeNull();
    expect(await readTeam(fake({ ...tables, units: { data: null } }).client, TEAM, decrypt)).toBeNull();
    expect(await readTeam(fake(tables).client, "x", decrypt)).toBeNull();
  });

  it("erro ao ler os membros: nulo, nunca lista vazia que pareça equipe vazia", async () => {
    expect(await readTeam(fake({ ...tables, unit_members: { error: { code: "XX" } } }).client, TEAM, decrypt)).toBeNull();
  });

  it("só lê os vínculos abertos da equipe", async () => {
    const f = fake(tables);
    await readTeam(f.client, TEAM, decrypt);
    expect(f.reads.find((r) => r.table === "unit_members")?.filters).toEqual(expect.arrayContaining([["eq", "unit_id", TEAM], ["is", "left_at", null]]));
  });
});

describe("papéis pela casa (#526)", () => {
  it("setTeamSpokesperson chama a função do banco; nulo tira", async () => {
    const f = fake();
    expect(await setTeamSpokesperson(f.client, { teamId: TEAM, profileId: P1 })).toEqual({ ok: true });
    expect(await setTeamSpokesperson(f.client, { teamId: TEAM, profileId: null })).toEqual({ ok: true });
    expect(f.rpcCalls).toEqual([
      { fn: "set_team_spokesperson", args: { p_team: TEAM, p_profile: P1 } },
      { fn: "set_team_spokesperson", args: { p_team: TEAM, p_profile: null } },
    ]);
  });

  it.each([
    ["PT422", "wrong_house"],
    ["42501", "forbidden"],
    ["P0002", "not_member"],
  ])("o erro %s do banco vira %s (o líder também)", async (code, error) => {
    expect(await setTeamSpokesperson(fake({}, { error: { code } }).client, { teamId: TEAM, profileId: P1 })).toEqual({ ok: false, error });
    expect(await setTeamLead(fake({}, { error: { code } }).client, { teamId: TEAM, profileId: P1 })).toEqual({ ok: false, error });
  });

  it("readTeamRoles lê a função do banco; erro ou formato errado: nulo", async () => {
    const row = { profile_id: P1, team_role: "lead", house_fits: false, house_role: null };
    const f = fake({}, { data: [row] });
    expect((await readTeamRoles(f.client, TEAM))?.get(P1)).toEqual({ teamRole: "lead", houseFits: false, houseRole: null });
    expect(f.rpcCalls).toEqual([{ fn: "team_member_roles", args: { p_team: TEAM } }]);
    expect(await readTeamRoles(fake({}, { error: { code: "42501" } }).client, TEAM)).toBeNull();
    expect(await readTeamRoles(fake().client, "x")).toBeNull();
  });

  it("readManagerPaths: os caminhos onde a pessoa é manager; erro: lista vazia", async () => {
    expect(await readManagerPaths(fake({ role_assignments: { data: [{ unit: { path: "br.sp" } }] } }).client, P1)).toEqual(["br.sp"]);
    expect(await readManagerPaths(fake({ role_assignments: { error: { code: "XX" } } }).client, P1)).toEqual([]);
  });
});
