// Encerrar o vínculo de casa (#702): a ação só compõe. Sessão com o JWT de quem está logado (R14), a RPC auditada
// decide quem alcança (R15) e a volta é para a lista da mesma tela, com o aviso ou o erro; o id da pessoa não vai
// para o log.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { instance } from "@config/instance";

const UNIT = "5f0c8a1e-2b3d-4c5e-8f9a-0b1c2d3e4f5a";
const PERSON = "7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const HOUSE = instance.houses[0]!.id;
type Rpc = { fn: string; args: Record<string, unknown> };
const calls: Rpc[] = [];
let rpcAnswer: { data: unknown; error: unknown } = { data: null, error: null };
let hasClient = true;
const logged: unknown[] = [];
const revalidated: string[] = [];

const client = { rpc: async (fn: string, args: Record<string, unknown>) => (calls.push({ fn, args }), rpcAnswer), from: () => ({}) };

vi.mock("server-only", () => ({}));
vi.mock("@/server/auth/session", () => ({ requireUserClient: async () => ({ user: { id: "0b6f2d4e-3c1a-4f8e-9d2b-7a5c6e1f0a93" }, client: {} }) }));
vi.mock("@/modules/houses", async (original) => ({
  ...(await original<typeof import("@/modules/houses")>()),
  sessionHouseClient: async () => (hasClient ? client : null),
}));
vi.mock("next/cache", () => ({ revalidatePath: (path: string) => revalidated.push(path) }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
}));
vi.mock("@/server/log", () => ({
  log: { info: () => {}, warn: (...a: unknown[]) => logged.push(a), error: (...a: unknown[]) => logged.push(a) },
}));

const { endHouseMembershipAction, reviewSeriesItemAction, setSeriesVideoAction } = await import("./actions");

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

const back = `/coordenacao/casa/${HOUSE}/${UNIT}/membros`;

beforeEach(() => {
  calls.length = 0;
  logged.length = 0;
  revalidated.length = 0;
  rpcAnswer = { data: null, error: null };
  hasClient = true;
});

describe("endHouseMembershipAction (#702)", () => {
  it("encerra pela RPC e volta à lista com o aviso", async () => {
    await expect(endHouseMembershipAction(form({ casa: HOUSE, unidade: UNIT, pessoa: PERSON }))).rejects.toThrow(`redirect:${back}?encerrado=1`);
    expect(calls).toEqual([{ fn: "end_house_membership", args: { p_profile: PERSON } }]);
    expect(revalidated).toEqual([back]);
  });

  it("recusa do banco volta com erro, e o id da pessoa não vai para o log", async () => {
    rpcAnswer = { data: null, error: { code: "42501" } };
    await expect(endHouseMembershipAction(form({ casa: HOUSE, unidade: UNIT, pessoa: PERSON }))).rejects.toThrow(`redirect:${back}?erro=forbidden`);
    expect(JSON.stringify(logged)).not.toContain(PERSON);
    rpcAnswer = { data: null, error: { code: "XX000" } };
    await expect(endHouseMembershipAction(form({ casa: HOUSE, unidade: UNIT, pessoa: PERSON }))).rejects.toThrow(`redirect:${back}?erro=failed`);
  });

  it("pessoa inválida nem chega ao banco", async () => {
    await expect(endHouseMembershipAction(form({ casa: HOUSE, unidade: UNIT, pessoa: "x" }))).rejects.toThrow(`redirect:${back}?erro=failed`);
    expect(calls).toEqual([]);
  });

  it("casa ou unidade fora da regra volta à coordenação, sem chamar o banco", async () => {
    await expect(endHouseMembershipAction(form({ casa: "nao-existe", unidade: UNIT, pessoa: PERSON }))).rejects.toThrow("redirect:/coordenacao");
    await expect(endHouseMembershipAction(form({ casa: HOUSE, unidade: "../x", pessoa: PERSON }))).rejects.toThrow("redirect:/coordenacao");
    expect(calls).toEqual([]);
  });

  it("sem cliente da sessão: erro, sem chamar o banco", async () => {
    hasClient = false;
    await expect(endHouseMembershipAction(form({ casa: HOUSE, unidade: UNIT, pessoa: PERSON }))).rejects.toThrow(`redirect:${back}?erro=failed`);
    expect(calls).toEqual([]);
  });
});

describe("trilha da série: ações do líder (#762)", () => {
  const of = { casa: HOUSE, unidade: UNIT, pessoa: PERSON, item: "columns" };

  it("confirma sem motivo e volta para a página da pessoa", async () => {
    await expect(reviewSeriesItemAction(form(of))).rejects.toThrow(`redirect:${back}/${PERSON}?ok=1`);
    expect(calls).toEqual([{ fn: "review_series_item", args: { p_person: PERSON, p_item: "columns", p_reason: null } }]);
  });

  it("devolve com motivo da lista; fora dela não chama o banco", async () => {
    await expect(reviewSeriesItemAction(form({ ...of, motivo: "incomplete" }))).rejects.toThrow("?ok=1");
    await expect(reviewSeriesItemAction(form({ ...of, motivo: "porque sim" }))).rejects.toThrow("?erro=invalid");
    expect(calls).toHaveLength(1);
  });

  it("salva o vídeo da pessoa e mostra a recusa do banco", async () => {
    await expect(setSeriesVideoAction(form({ ...of, video: "https://youtu.be/abc" }))).rejects.toThrow(`redirect:${back}/${PERSON}?ok=video`);
    rpcAnswer = { data: null, error: { code: "42501" } };
    await expect(setSeriesVideoAction(form({ ...of, video: "" }))).rejects.toThrow(`redirect:${back}/${PERSON}?erro=forbidden`);
    expect(calls.map((c) => c.args)).toEqual([
      { p_person: PERSON, p_url: "https://youtu.be/abc" },
      { p_person: PERSON, p_url: null },
    ]);
  });
});
