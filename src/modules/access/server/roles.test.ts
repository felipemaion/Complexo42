// Tela de papéis no servidor (#22): concessão neutra pelo banco, revogação que só conta como feita
// quando a RLS deixou atualizar a linha, e a leitura da tela (falha visível, nunca lista vazia).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AccessError, type AccessClient, type CoordinationClient } from "../types";

vi.mock("server-only", () => ({}));
vi.mock("@/server/log", () => ({ log: { info: () => {}, warn: () => {}, error: () => {} } }));

const { grantHouseLeaderByEmail, grantRoleByEmail, readHouseLeadersScreen, readRoleGrantsScreen, revokeRoleAssignment } = await import("./roles");

const ME = "0b6f2d4e-3c1a-4f8e-9d2b-7a5c6e1f0a93";
const OTHER = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
const UNIT = "5f0c8a1e-2b3d-4c5e-8f9a-0b1c2d3e4f5a";

type Call = { table: string; steps: [string, ...unknown[]][] };
type Answer = { data: unknown; error: unknown };

/** Como o PostgREST: a resposta vem cortada em 1000 linhas, sem aviso; `range` pede a fatia. */
function cut(call: Call, reply: Answer): Answer {
  if (!Array.isArray(reply.data)) return reply;
  const [, from = 0, to = 999] = (call.steps.find(([step]) => step === "range") ?? []) as [string, number?, number?];
  return { ...reply, data: reply.data.slice(from, Math.min(to + 1, from + 1000)) };
}

/** Cliente falso: cada `from()` grava os passos da consulta e responde com `answer(call)`. */
function fakeClient(answer: (call: Call) => Answer) {
  const calls: Call[] = [];
  const client = {
    from(table: string) {
      const call: Call = { table, steps: [] };
      calls.push(call);
      const chain: Record<string, unknown> = {
        then: (resolve: (value: Answer) => unknown) => resolve(cut(call, answer(call))),
      };
      for (const step of ["select", "update", "eq", "is", "in", "order", "range"]) {
        chain[step] = (...args: unknown[]) => (call.steps.push([step, ...args]), chain);
      }
      return chain;
    },
  };
  return { client: client as unknown as CoordinationClient, calls };
}

describe("grantRoleByEmail", () => {
  let rpcCalls: { fn: string; args: Record<string, unknown> }[];
  let reply: Answer;
  const client = {
    rpc: async (fn: string, args: Record<string, unknown>) => (rpcCalls.push({ fn, args }), reply),
  } as unknown as AccessClient;

  beforeEach(() => {
    rpcCalls = [];
    reply = { data: null, error: null };
  });

  it("chama grant_role_by_email com e-mail, papel e unidade", async () => {
    await grantRoleByEmail(client, { email: "pessoa@exemplo.org", role: "monitor", unitId: UNIT });
    expect(rpcCalls).toEqual([{ fn: "grant_role_by_email", args: { p_email: "pessoa@exemplo.org", p_role: "monitor", p_unit: UNIT } }]);
  });

  it("limite de tentativas (54000) → rate_limited; sessão negada (42501) → forbidden", async () => {
    reply = { data: null, error: { code: "54000", message: "too_many_attempts" } };
    await expect(grantRoleByEmail(client, { email: "a@exemplo.org", role: "manager", unitId: UNIT })).rejects.toEqual(new AccessError("rate_limited"));
    reply = { data: null, error: { code: "42501", message: "x" } };
    await expect(grantRoleByEmail(client, { email: "a@exemplo.org", role: "manager", unitId: UNIT })).rejects.toEqual(new AccessError("forbidden"));
  });

  it("papel fora da tela não chega ao banco", async () => {
    // @ts-expect-error: papel que a tela não concede
    await expect(grantRoleByEmail(client, { email: "a@exemplo.org", role: "tech_admin", unitId: UNIT })).rejects.toThrow();
    expect(rpcCalls).toEqual([]);
  });
});

describe("revokeRoleAssignment", () => {
  it("atualiza só a atribuição ainda ativa e confirma pela linha devolvida", async () => {
    const { client, calls } = fakeClient(() => ({ data: [{ id: UNIT }], error: null }));
    expect(await revokeRoleAssignment(client, UNIT)).toEqual({ ok: true });
    const [call] = calls;
    expect(call?.table).toBe("role_assignments");
    expect(call?.steps[0]?.[0]).toBe("update");
    expect(call?.steps.slice(1)).toEqual([
      ["eq", "id", UNIT],
      ["is", "revoked_at", null],
      ["select", "id"],
    ]);
  });

  it("a RLS não deixou atualizar nada → forbidden (nunca sucesso silencioso)", async () => {
    const { client } = fakeClient(() => ({ data: [], error: null }));
    expect(await revokeRoleAssignment(client, UNIT)).toEqual({ ok: false, error: "forbidden" });
  });

  it("erro do banco → failed", async () => {
    const { client } = fakeClient(() => ({ data: null, error: { code: "XX000" } }));
    expect(await revokeRoleAssignment(client, UNIT)).toEqual({ ok: false, error: "failed" });
  });
});

describe("readRoleGrantsScreen", () => {
  const units = [
    { id: "u-root", name: "Brasil", path: "br", status: "active" },
    { id: "u-sp", name: "São Paulo", path: "br.sp", status: "active" },
    { id: "u-abc", name: "ABC", path: "br.sp.abc", status: "active" },
    { id: "u-old", name: "Antiga", path: "br.sp.old", status: "archived" },
  ];
  const assignment = (over: Record<string, unknown>) => ({
    id: "a1",
    profile_id: OTHER,
    role: "monitor",
    granted_by: ME,
    granted_at: "2026-11-30T12:00:00Z",
    unit_id: "u-abc",
    unit: { path: "br.sp.abc" },
    ...over,
  });

  function screenClient(assignments: unknown[], failOn?: string) {
    return fakeClient((call) => {
      const columns = String(call.steps.find(([step]) => step === "select")?.[1] ?? "");
      if (failOn && columns.includes(failOn)) return { data: null, error: { code: "XX000" } };
      if (call.table === "units") return { data: units, error: null };
      if (call.table === "profiles") return { data: [{ id: OTHER, display_name_enc: "v1.cifrado" }], error: null };
      if (columns.startsWith("unit:")) return { data: [{ unit: { path: "br.sp" } }], error: null };
      return { data: assignments, error: null };
    });
  }

  it("unidades ativas abaixo da do gestor e papéis no escopo, com o nome decifrado", async () => {
    const { client, calls } = screenClient([assignment({}), assignment({ id: "a2", profile_id: ME, unit: { path: "br.sp.abc" } })]);
    const decrypt = vi.fn(async () => "Pessoa Fictícia");
    const screen = await readRoleGrantsScreen(client, ME, decrypt);
    expect(screen.units).toEqual([{ id: "u-abc", label: "São Paulo › ABC" }]);
    expect(screen.roles).toEqual([{ id: "a1", name: "Pessoa Fictícia", role: "monitor", unitLabel: "São Paulo › ABC", grantedAt: "2026-11-30T12:00:00Z" }]);
    expect(decrypt).toHaveBeenCalledWith("v1.cifrado", { table: "profiles", column: "display_name_enc", rowId: OTHER });
    const list = calls.find((call) => String(call.steps[0]?.[1]).startsWith("id,profile_id"));
    expect(list?.steps).toContainEqual(["is", "house_key", null]);
    expect(list?.steps).toContainEqual(["is", "revoked_at", null]);
  });

  it("nome que não decifra → nulo, a linha continua", async () => {
    const { client } = screenClient([assignment({})]);
    const screen = await readRoleGrantsScreen(client, ME, async () => {
      throw new Error("chave");
    });
    expect(screen.roles[0]?.name).toBeNull();
  });

  it("lê por páginas e busca os nomes em lotes: com mais de 1000 equipes e papéis, nada some (#685)", async () => {
    const teams = Array.from({ length: 2500 }, (_, n) => ({ id: `t${n}`, name: `Equipe ${n}`, path: `br.sp.t${n}`, status: "active" }));
    const people = Array.from({ length: 1500 }, (_, n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`);
    const many = people.map((id, n) => assignment({ id: `a${n}`, profile_id: id, unit_id: `t${n}`, unit: { path: `br.sp.t${n}` } }));
    const { client, calls } = fakeClient((call) => {
      const columns = String(call.steps.find(([step]) => step === "select")?.[1] ?? "");
      if (call.table === "units") return { data: [...units, ...teams], error: null };
      if (call.table === "profiles") {
        const ids = call.steps.find(([step]) => step === "in")?.[2] as string[];
        return { data: ids.map((id) => ({ id, display_name_enc: null })), error: null };
      }
      if (columns.startsWith("unit:")) return { data: [{ unit: { path: "br.sp" } }], error: null };
      return { data: many, error: null };
    });
    const screen = await readRoleGrantsScreen(client, ME, async () => "x");
    expect(screen.units).toHaveLength(2501);
    expect(screen.roles).toHaveLength(1500);
    const lots = calls.filter((call) => call.table === "profiles").map((call) => (call.steps.find(([step]) => step === "in")?.[2] as string[]).length);
    expect(Math.max(...lots)).toBeLessThanOrEqual(100);
    expect(lots.reduce((a, b) => a + b, 0)).toBe(1500);
  });

  it("falha ao ler os papéis → erro visível, não lista vazia", async () => {
    const { client } = screenClient([], "id,profile_id");
    await expect(readRoleGrantsScreen(client, ME)).rejects.toThrow("role_grants_read_failed:assignments");
  });
});

describe("líder de casa (#526, #540)", () => {
  it("grantHouseLeaderByEmail chama a função do banco; recusa vira forbidden", async () => {
    const rpcCalls: { fn: string; args: Record<string, unknown> }[] = [];
    let reply: Answer = { data: "named", error: null };
    const client = { rpc: async (fn: string, args: Record<string, unknown>) => (rpcCalls.push({ fn, args }), reply) } as unknown as AccessClient;
    expect(await grantHouseLeaderByEmail(client, { email: "a@exemplo.org", unitId: UNIT, house: "casa-b" })).toBe("named");
    expect(rpcCalls).toEqual([{ fn: "grant_house_leader_by_email", args: { p_email: "a@exemplo.org", p_unit: UNIT, p_house: "casa-b" } }]);
    for (const outcome of ["already", "outside_territory", "other_house", "not_confirmed"]) {
      reply = { data: outcome, error: null };
      expect(await grantHouseLeaderByEmail(client, { email: "a@exemplo.org", unitId: UNIT, house: "casa-b" })).toBe(outcome);
    }
    // Resposta que o app não conhece nunca vira sucesso.
    for (const data of [null, "outro"]) {
      reply = { data, error: null };
      await expect(grantHouseLeaderByEmail(client, { email: "a@exemplo.org", unitId: UNIT, house: "casa-b" })).rejects.toEqual(new AccessError("db_error"));
    }
    reply = { data: null, error: { code: "42501" } };
    await expect(grantHouseLeaderByEmail(client, { email: "a@exemplo.org", unitId: UNIT, house: "casa-b" })).rejects.toEqual(new AccessError("forbidden"));
  });

  const ROOT = "6b7c8d9e-0f1a-4b2c-9d3e-4f5a6b7c8d9e";
  const STATE = "7c8d9e0f-1a2b-4c3d-8e4f-5a6b7c8d9e0f";
  const units = [
    { id: ROOT, name: "Nacional", path: "br", status: "active", type: { key: "national" } },
    { id: STATE, name: "São Paulo", path: "br.sp", status: "active", type: { key: "state" } },
    { id: UNIT, name: "ABC", path: "br.sp.abc", status: "active", type: { key: "region" } },
    { id: "arq", name: "Velha", path: "br.sp.velha", status: "archived", type: { key: "region" } },
  ];
  const leader = (id: string, unitId: string) => ({ id, profile_id: OTHER, house_key: "casa-b", granted_at: "2026-12-01T00:00:00Z", unit_id: unitId });
  // Responde: os papéis de manager (`own`), as unidades e os líderes (um na região, um no estado).
  const screen = (own: string[]) =>
    fakeClient((call) => {
      if (call.table === "profiles") return { data: [{ id: OTHER, display_name_enc: null }], error: null };
      if (call.table === "units") return { data: units, error: null };
      const leaders = call.steps.some(([step, , value]) => step === "eq" && value === "house_coordinator");
      return leaders
        ? { data: [leader("r1", UNIT), leader("r2", STATE)], error: null }
        : { data: own.map((path) => ({ unit: { path } })), error: null };
    });

  it("coordenador regional: a própria região (textos da região), com os líderes dela", async () => {
    const { client } = screen(["br.sp.abc"]);
    expect(await readHouseLeadersScreen(client, ME, async () => "x")).toEqual({
      units: [{ id: UNIT, label: "São Paulo › ABC", group: "São Paulo", short: "ABC" }],
      regional: true,
      leaders: [{ id: "r1", name: null, house: "casa-b", unitLabel: "São Paulo › ABC", grantedAt: "2026-12-01T00:00:00Z" }],
    });
  });

  it("estadual (#540): o próprio estado e as regiões ativas abaixo dele, com os líderes de todos", async () => {
    const { client } = screen(["br.sp"]);
    const result = await readHouseLeadersScreen(client, ME, async () => "x");
    expect(result.units).toEqual([
      { id: STATE, label: "São Paulo", group: "São Paulo", short: null },
      { id: UNIT, label: "São Paulo › ABC", group: "São Paulo", short: "ABC" },
    ]);
    expect(result.regional).toBe(false);
    expect(result.leaders.map((row) => row.id)).toEqual(["r1", "r2"]);
  });

  it("nacional (#540): a raiz, o estado e a região, com os líderes de todos", async () => {
    const { client, calls } = screen(["br"]);
    const result = await readHouseLeadersScreen(client, ME, async () => "x");
    expect(result.units.map((unit) => [unit.label, unit.group, unit.short])).toEqual([
      ["Nacional", null, null],
      ["São Paulo", "São Paulo", null],
      ["São Paulo › ABC", "São Paulo", "ABC"],
    ]);
    expect(result.leaders.map((row) => [row.id, row.unitLabel])).toEqual([
      ["r1", "São Paulo › ABC"],
      ["r2", "São Paulo"],
    ]);
    // Sem `in(unit_id, …)`: a lista do nacional estouraria a URL.
    expect(calls.find((call) => call.steps.some(([, , value]) => value === "house_coordinator"))?.steps.some(([step]) => step === "in")).toBe(false);
  });

  it("lê unidades e líderes por páginas: com mais de 1000 de cada, nada some (#685)", async () => {
    const teams = Array.from({ length: 1500 }, (_, n) => ({ id: `t${n}`, name: `Equipe ${n}`, path: `br.sp.abc.t${n}`, status: "active", type: { key: "team" } }));
    const leaders = Array.from({ length: 1500 }, (_, n) => leader(`l${n}`, UNIT));
    const { client } = fakeClient((call) => {
      if (call.table === "profiles") return { data: [], error: null };
      // A região fica depois das 1000 primeiras: sem páginas, ela some da lista.
      if (call.table === "units") return { data: [...teams, ...units], error: null };
      const isLeaders = call.steps.some(([step, , value]) => step === "eq" && value === "house_coordinator");
      return isLeaders ? { data: leaders, error: null } : { data: [{ unit: { path: "br.sp.abc" } }], error: null };
    });
    const result = await readHouseLeadersScreen(client, ME, async () => "x");
    expect(result.units.map((unit) => unit.id)).toEqual([UNIT]);
    expect(result.leaders).toHaveLength(1500);
  });

  it("sem gestão: listas vazias, sem ler unidades nem líderes", async () => {
    const { client, calls } = screen([]);
    expect(await readHouseLeadersScreen(client, ME)).toEqual({ units: [], regional: false, leaders: [] });
    expect(calls).toHaveLength(1);
  });

  it("erro do banco: falha visível", async () => {
    const { client } = fakeClient(() => ({ data: null, error: { code: "XX" } }));
    await expect(readHouseLeadersScreen(client, ME)).rejects.toThrow("role_grants_read_failed:own_roles");
  });
});
