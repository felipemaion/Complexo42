// Decisão da coordenação sobre o pedido de troca de equipe (#607): formulário conferido antes do banco; a recusa do
// banco volta como código curto (`troca-erro`), o sucesso como `troca`, na lista de equipes.
import { beforeEach, describe, expect, it, vi } from "vitest";

const REQUEST = "33333333-3333-4333-8333-333333333333";
const TEAM = "22222222-2222-4222-8222-222222222222";
const houseClient = { rpc: async () => ({ data: null, error: null }), from: () => ({}) };
let signedIn = true;
type Outcome = { ok: true } | { ok: false; error: string };
const decideTeamSwap = vi.fn(async (): Promise<Outcome> => ({ ok: true }));

vi.mock("@/modules/teams", async () => {
  const { parseSwapDecisionForm } = await import("@/modules/teams/domain/team-swap");
  return { parseSwapDecisionForm, decideTeamSwap };
});
vi.mock("@/modules/houses", () => ({ sessionHouseClient: async () => (signedIn ? houseClient : null) }));
vi.mock("@/server/auth/session", () => ({ requireUserClient: async () => ({ user: { id: "u" }, client: {} }) }));
vi.mock("@/server/auth/routes", () => ({ HOME_PATH: "/inicio" }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));
vi.mock("@/server/log", () => ({ log: { info: () => {}, warn: () => {}, error: () => {} } }));

const { decideSwapAction } = await import("./swap-actions");
const PATH = "/coordenacao/equipes";

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

beforeEach(() => {
  signedIn = true;
  decideTeamSwap.mockReset().mockImplementation(async () => ({ ok: true }));
});

describe("decideSwapAction", () => {
  it("aprova, recusa e move, cada um com a sua mensagem", async () => {
    await expect(decideSwapAction(form({ pedido: REQUEST, acao: "aprovar" }))).rejects.toThrow(`REDIRECT:${PATH}?troca=approved#pedidos-de-troca`);
    expect(decideTeamSwap).toHaveBeenLastCalledWith(houseClient, { requestId: REQUEST, action: "approve", teamId: null });
    await expect(decideSwapAction(form({ pedido: REQUEST, acao: "recusar" }))).rejects.toThrow(`REDIRECT:${PATH}?troca=refused#pedidos-de-troca`);
    await expect(decideSwapAction(form({ pedido: REQUEST, acao: "mover", destino: TEAM }))).rejects.toThrow(`REDIRECT:${PATH}?troca=moved#pedidos-de-troca`);
    expect(decideTeamSwap).toHaveBeenLastCalledWith(houseClient, { requestId: REQUEST, action: "move", teamId: TEAM });
  });

  it("formulário inválido (mover sem destino): erro sem chamar o banco", async () => {
    await expect(decideSwapAction(form({ pedido: REQUEST, acao: "mover" }))).rejects.toThrow(`REDIRECT:${PATH}?troca-erro=invalid#pedidos-de-troca`);
    expect(decideTeamSwap).not.toHaveBeenCalled();
  });

  it("a recusa do banco volta com o motivo curto", async () => {
    decideTeamSwap.mockImplementation(async () => ({ ok: false, error: "unavailable" }));
    await expect(decideSwapAction(form({ pedido: REQUEST, acao: "aprovar" }))).rejects.toThrow(`REDIRECT:${PATH}?troca-erro=unavailable#pedidos-de-troca`);
  });

  it("sem cliente de sessão volta para a página inicial", async () => {
    signedIn = false;
    await expect(decideSwapAction(form({ pedido: REQUEST, acao: "aprovar" }))).rejects.toThrow("REDIRECT:/inicio");
    expect(decideTeamSwap).not.toHaveBeenCalled();
  });
});
