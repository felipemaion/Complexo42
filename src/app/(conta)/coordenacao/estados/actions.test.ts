// Server actions da coordenação estadual (#541): nomear é o `grant_role_by_email` com o papel de gestor no estado, com
// resposta neutra; o próprio e-mail vira `self` sem chamar o banco; nenhum e-mail vai para o log. Retirar volta ao
// mesmo estado e a recusa da RLS não vira sucesso.
import { beforeEach, describe, expect, it, vi } from "vitest";

const ME = "0b6f2d4e-3c1a-4f8e-9d2b-7a5c6e1f0a93";
const STATE = "5f0c8a1e-2b3d-4c5e-8f9a-0b1c2d3e4f5a";
const ASSIGNMENT = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";

type Rpc = { fn: string; args: Record<string, unknown> };
const calls: Rpc[] = [];
let answer: { data: unknown; error: unknown } = { data: null, error: null };
let updatedRows: unknown[] = [];
let stateUnits: unknown[] = [];
const unitReads: unknown[][] = [];
const unitChain = {
  eq: (...args: unknown[]) => (unitReads.push(["eq", ...args]), unitChain),
  not: (...args: unknown[]) => (unitReads.push(["not", ...args]), unitChain),
  then: (resolve: (value: unknown) => unknown) => resolve({ data: stateUnits, error: null }),
};
const updateChain = {
  eq: () => updateChain,
  is: () => updateChain,
  select: () => Promise.resolve({ data: updatedRows, error: null }),
};
const client = {
  auth: { getUser: async () => ({ data: { user: { id: ME, email: "Nacional@Exemplo.org" } }, error: null }) },
  rpc: async (fn: string, args: Record<string, unknown>) => (calls.push({ fn, args }), answer),
  from: (table: string) => (table === "units" ? { select: () => unitChain } : { update: () => updateChain }),
};
const logged: unknown[] = [];

class Redirected extends Error {}

vi.mock("server-only", () => ({}));
vi.mock("@/server/auth/session", () => ({ requireUserClient: async () => ({ user: { id: ME }, client }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Redirected(url);
  },
}));
vi.mock("@/server/log", () => ({
  log: { info: () => {}, warn: (...a: unknown[]) => logged.push(a), error: (...a: unknown[]) => logged.push(a) },
}));

const { nameStateCoordinatorAction, revokeStateCoordinatorAction } = await import("./actions");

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
  updatedRows = [];
  stateUnits = [{ id: STATE }];
  unitReads.length = 0;
});

describe("nameStateCoordinatorAction", () => {
  it("e-mail de outra pessoa → papel de gestor no estado, resposta neutra", async () => {
    const state = await nameStateCoordinatorAction({ status: "idle" }, form({ email: "Outra@Exemplo.org", estado: STATE }));
    expect(state).toEqual({ status: "done" });
    expect(calls).toEqual([{ fn: "grant_role_by_email", args: { p_email: "outra@exemplo.org", p_role: "manager", p_unit: STATE } }]);
  });

  it("S3: o uuid tem de ser um estado ativo (unidade com sigla); região, equipe ou outra unidade é recusada sem nomear", async () => {
    stateUnits = [];
    const state = await nameStateCoordinatorAction({ status: "idle" }, form({ email: "outra@exemplo.org", estado: STATE }));
    expect(state).toEqual({ status: "error", error: "failed" });
    expect(calls).toEqual([]);
    expect(unitReads).toEqual(expect.arrayContaining([["eq", "id", STATE], ["not", "state_code", "is", null], ["eq", "status", "active"]]));
  });

  it("o próprio e-mail → self, sem chamar o banco", async () => {
    const state = await nameStateCoordinatorAction({ status: "idle" }, form({ email: " nacional@exemplo.org", estado: STATE }));
    expect(state).toEqual({ status: "error", error: "self" });
    expect(calls).toEqual([]);
  });

  it("e-mail inválido não chama o banco; a recusa do banco vira forbidden; nada de e-mail no log", async () => {
    expect(await nameStateCoordinatorAction({ status: "idle" }, form({ email: "x", estado: STATE }))).toEqual({ status: "error", error: "invalid_email" });
    expect(calls).toEqual([]);
    answer = { data: null, error: { code: "42501", message: "outra@exemplo.org" } };
    expect(await nameStateCoordinatorAction({ status: "idle" }, form({ email: "outra@exemplo.org", estado: STATE }))).toEqual({
      status: "error",
      error: "forbidden",
    });
    expect(JSON.stringify(logged)).not.toContain("@");
  });
});

describe("revokeStateCoordinatorAction", () => {
  it("retirada aceita volta ao mesmo estado com o aviso", async () => {
    updatedRows = [{ id: ASSIGNMENT }];
    expect(await redirectOf(() => revokeStateCoordinatorAction(form({ atribuicao: ASSIGNMENT, uf: "SP" })))).toBe(
      "/coordenacao/estados?uf=SP&retirado=1",
    );
  });

  it("a RLS não deixou passar → forbidden, nunca sucesso", async () => {
    updatedRows = [];
    expect(await redirectOf(() => revokeStateCoordinatorAction(form({ atribuicao: ASSIGNMENT, uf: "SP" })))).toBe(
      "/coordenacao/estados?uf=SP&erro=forbidden",
    );
  });

  it("pedido inválido → failed, sem tocar no banco", async () => {
    expect(await redirectOf(() => revokeStateCoordinatorAction(form({ atribuicao: "x" })))).toBe("/coordenacao/estados?erro=failed");
  });
});
