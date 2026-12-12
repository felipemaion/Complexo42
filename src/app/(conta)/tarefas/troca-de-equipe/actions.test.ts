// Ações do membro no pedido de troca de equipe (#607): o cliente da sessão, o formulário conferido antes do banco e a
// resposta do banco como código curto no endereço; sucesso volta com a mensagem.
import { beforeEach, describe, expect, it, vi } from "vitest";

const TEAM = "22222222-2222-4222-8222-222222222222";
const houseClient = { rpc: async () => ({ data: null, error: null }), from: () => ({}) };
let signedIn = true;
type Outcome = { ok: true } | { ok: false; error: string };
const requestTeamSwap = vi.fn(async (): Promise<Outcome> => ({ ok: true }));
const cancelTeamSwap = vi.fn(async (): Promise<Outcome> => ({ ok: true }));

vi.mock("@/modules/teams", async () => {
  const { parseSwapRequestForm } = await import("@/modules/teams/domain/team-swap");
  return { parseSwapRequestForm, requestTeamSwap, cancelTeamSwap };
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

const { cancelSwapAction, requestSwapAction } = await import("./actions");
const PATH = "/tarefas/troca-de-equipe";

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

beforeEach(() => {
  signedIn = true;
  requestTeamSwap.mockReset().mockImplementation(async () => ({ ok: true }));
  cancelTeamSwap.mockReset().mockImplementation(async () => ({ ok: true }));
});

describe("requestSwapAction", () => {
  it("pede a equipe escolhida, ou qualquer outra", async () => {
    await expect(requestSwapAction(form({ equipe: TEAM }))).rejects.toThrow(`REDIRECT:${PATH}?ok=sent`);
    expect(requestTeamSwap).toHaveBeenLastCalledWith(houseClient, TEAM);
    await expect(requestSwapAction(form({ equipe: "qualquer" }))).rejects.toThrow(`REDIRECT:${PATH}?ok=sent`);
    expect(requestTeamSwap).toHaveBeenLastCalledWith(houseClient, null);
  });

  it("sem escolha ou com texto livre: erro sem chamar o banco", async () => {
    await expect(requestSwapAction(form({}))).rejects.toThrow(`REDIRECT:${PATH}?erro=invalid`);
    await expect(requestSwapAction(form({ equipe: "Equipe A2" }))).rejects.toThrow(`REDIRECT:${PATH}?erro=invalid`);
    expect(requestTeamSwap).not.toHaveBeenCalled();
  });

  it("a recusa do banco volta com o motivo curto", async () => {
    requestTeamSwap.mockImplementation(async () => ({ ok: false, error: "window_closed" }));
    await expect(requestSwapAction(form({ equipe: TEAM }))).rejects.toThrow(`REDIRECT:${PATH}?erro=window_closed`);
  });

  it("sem cliente de sessão volta para a página inicial", async () => {
    signedIn = false;
    await expect(requestSwapAction(form({ equipe: TEAM }))).rejects.toThrow("REDIRECT:/inicio");
    expect(requestTeamSwap).not.toHaveBeenCalled();
  });
});

describe("cancelSwapAction", () => {
  it("desiste e avisa", async () => {
    await expect(cancelSwapAction()).rejects.toThrow(`REDIRECT:${PATH}?ok=cancelled`);
    expect(cancelTeamSwap).toHaveBeenCalledWith(houseClient);
  });

  it("sem pedido aberto volta com o motivo", async () => {
    cancelTeamSwap.mockImplementation(async () => ({ ok: false, error: "unavailable" }));
    await expect(cancelSwapAction()).rejects.toThrow(`REDIRECT:${PATH}?erro=unavailable`);
  });
});
