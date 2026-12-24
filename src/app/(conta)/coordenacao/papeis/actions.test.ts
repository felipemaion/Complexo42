// Server actions da tela de papéis (#22): pedido inválido não chama o banco; a concessão chama
// `grant_role_by_email` com o JWT de quem está logado e responde de forma neutra; o e-mail nunca
// vai para o log; a revogação que a RLS não deixou passar não vira sucesso.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { instance } from "@config/instance";

const UNIT = "5f0c8a1e-2b3d-4c5e-8f9a-0b1c2d3e4f5a";
type Rpc = { fn: string; args: Record<string, unknown> };
const calls: Rpc[] = [];
let rpcAnswer: { data: unknown; error: unknown } = { data: null, error: null };
let updatedRows: unknown[] = [];
const updates: unknown[][] = [];

const updateChain = {
  eq: (...args: unknown[]) => (updates.push(["eq", ...args]), updateChain),
  is: (...args: unknown[]) => (updates.push(["is", ...args]), updateChain),
  select: () => Promise.resolve({ data: updatedRows, error: null }),
};
const client = {
  rpc: async (fn: string, args: Record<string, unknown>) => (calls.push({ fn, args }), rpcAnswer),
  from: () => ({ update: (values: unknown) => (updates.push(["update", values]), updateChain) }),
};
const logged: unknown[] = [];

vi.mock("server-only", () => ({}));
vi.mock("@/server/auth/session", () => ({
  requireUserClient: async () => ({ user: { id: "0b6f2d4e-3c1a-4f8e-9d2b-7a5c6e1f0a93" }, client }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
}));
vi.mock("@/server/log", () => ({
  log: { info: () => {}, warn: (...a: unknown[]) => logged.push(a), error: (...a: unknown[]) => logged.push(a) },
}));

const { grantHouseLeaderAction, grantRoleAction, revokeRoleAction } = await import("./actions");

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

beforeEach(() => {
  calls.length = 0;
  logged.length = 0;
  updates.length = 0;
  rpcAnswer = { data: null, error: null };
  updatedRows = [];
});

describe("grantRoleAction", () => {
  it("pedido válido: chama o banco e responde de forma neutra", async () => {
    const state = await grantRoleAction({ status: "idle" }, form({ email: " Pessoa@Exemplo.org", papel: "spokesperson", unidade: UNIT }));
    expect(state).toEqual({ status: "done" });
    expect(calls).toEqual([{ fn: "grant_role_by_email", args: { p_email: "pessoa@exemplo.org", p_role: "spokesperson", p_unit: UNIT } }]);
  });

  it("pedido inválido não chama o banco", async () => {
    expect(await grantRoleAction({ status: "idle" }, form({ email: "x", papel: "monitor", unidade: UNIT }))).toEqual({ status: "error", error: "invalid_email" });
    expect(await grantRoleAction({ status: "idle" }, form({ email: "a@exemplo.org", papel: "tech_admin", unidade: UNIT }))).toEqual({
      status: "error",
      error: "invalid_role",
    });
    expect(calls).toEqual([]);
  });

  it("limite por hora → rate_limited; sem sessão de membro ativo → forbidden", async () => {
    rpcAnswer = { data: null, error: { code: "54000", message: "too_many_attempts" } };
    expect(await grantRoleAction({ status: "idle" }, form({ email: "a@exemplo.org", papel: "monitor", unidade: UNIT }))).toEqual({ status: "error", error: "rate_limited" });
    rpcAnswer = { data: null, error: { code: "42501", message: "x" } };
    expect(await grantRoleAction({ status: "idle" }, form({ email: "a@exemplo.org", papel: "monitor", unidade: UNIT }))).toEqual({ status: "error", error: "forbidden" });
  });

  it("falha do banco: erro genérico e o log sem o e-mail", async () => {
    rpcAnswer = { data: null, error: { code: "XX000", message: "pessoa@exemplo.org" } };
    expect(await grantRoleAction({ status: "idle" }, form({ email: "pessoa@exemplo.org", papel: "monitor", unidade: UNIT }))).toEqual({ status: "error", error: "failed" });
    expect(JSON.stringify(logged)).not.toContain("exemplo.org");
  });
});

describe("revokeRoleAction", () => {
  it("revoga e volta com o aviso", async () => {
    updatedRows = [{ id: UNIT }];
    await expect(revokeRoleAction(form({ atribuicao: UNIT }))).rejects.toThrow("redirect:/coordenacao/papeis?retirado=1");
    expect(updates).toContainEqual(["eq", "id", UNIT]);
  });

  it("a RLS não deixou revogar → erro de permissão, não sucesso", async () => {
    updatedRows = [];
    await expect(revokeRoleAction(form({ atribuicao: UNIT }))).rejects.toThrow("redirect:/coordenacao/papeis?erro=forbidden");
  });

  it("pedido sem id não chama o banco", async () => {
    await expect(revokeRoleAction(form({ atribuicao: "x" }))).rejects.toThrow("redirect:/coordenacao/papeis?erro=failed");
    expect(updates).toEqual([]);
  });
});

describe("grantHouseLeaderAction (#526)", () => {
  const HOUSE = instance.houses[0]!.id;
  it("pedido válido: chama o banco e diz que nomeou, ou que já era", async () => {
    rpcAnswer = { data: "named", error: null };
    const state = await grantHouseLeaderAction({ status: "idle" }, form({ email: "Pessoa@Exemplo.org", regiao: UNIT, casa: HOUSE }));
    expect(state).toEqual({ status: "done", outcome: "named" });
    expect(calls).toEqual([{ fn: "grant_house_leader_by_email", args: { p_email: "pessoa@exemplo.org", p_unit: UNIT, p_house: HOUSE } }]);
    rpcAnswer = { data: "already", error: null };
    expect(await grantHouseLeaderAction({ status: "idle" }, form({ email: "a@exemplo.org", regiao: UNIT, casa: HOUSE }))).toEqual({ status: "done", outcome: "already" });
  });

  it.each(["outside_territory", "other_house", "not_confirmed"] as const)("não nomeou (%s): erro com o motivo, nunca sucesso", async (error) => {
    rpcAnswer = { data: error, error: null };
    expect(await grantHouseLeaderAction({ status: "idle" }, form({ email: "a@exemplo.org", regiao: UNIT, casa: HOUSE }))).toEqual({ status: "error", error });
  });

  it("casa que não existe: invalid, sem chamar o banco", async () => {
    expect(await grantHouseLeaderAction({ status: "idle" }, form({ email: "a@exemplo.org", regiao: UNIT, casa: "nao-existe" }))).toEqual({
      status: "error",
      error: "invalid",
    });
    expect(calls).toEqual([]);
  });

  it("recusa do banco vira forbidden; erro inesperado vai ao log sem o e-mail", async () => {
    rpcAnswer = { data: null, error: { code: "42501" } };
    expect(await grantHouseLeaderAction({ status: "idle" }, form({ email: "a@exemplo.org", regiao: UNIT, casa: HOUSE }))).toEqual({
      status: "error",
      error: "forbidden",
    });
    rpcAnswer = { data: null, error: { code: "XX000" } };
    expect(await grantHouseLeaderAction({ status: "idle" }, form({ email: "a@exemplo.org", regiao: UNIT, casa: HOUSE }))).toEqual({
      status: "error",
      error: "failed",
    });
    expect(JSON.stringify(logged)).not.toContain("a@exemplo.org");
  });
});
