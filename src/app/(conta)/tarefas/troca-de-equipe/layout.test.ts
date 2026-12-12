// Guard da troca de equipe (#607) no layout: com `loading.tsx` no segmento, o notFound() da página sairia como 200.
// Quem não é membro de verdade (a função devolve null) recebe 404; quem é, ou se a leitura falhar, vê a página (que
// mostra o erro). Hoje o middleware leva quem não é membro ao termo ou à casa antes daqui: este guard é a segunda
// barreira, por isso o teste é de unidade e não E2E.
import { describe, expect, it, vi } from "vitest";

class NotFound extends Error {}
let state: { ok: true; swap: unknown } | { ok: false } = { ok: true, swap: null };
let client: object | null = {};

vi.mock("server-only", () => ({}));
vi.mock("@/server/auth/session", () => ({ requireUserClient: async () => ({ user: { id: "u" }, client: {} }) }));
vi.mock("@/modules/houses", () => ({ sessionHouseClient: async () => client }));
vi.mock("@/modules/teams", () => ({ readMyTeamSwap: async () => state }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new NotFound();
  },
}));

const { default: TeamSwapLayout } = await import("./layout");
const render = () => TeamSwapLayout({ children: "página" });

describe("layout /tarefas/troca-de-equipe", () => {
  it("quem não é membro de verdade recebe 404", async () => {
    client = {};
    state = { ok: true, swap: null };
    await expect(render()).rejects.toBeInstanceOf(NotFound);
  });

  it("sem cliente da sessão, 404", async () => {
    client = null;
    await expect(render()).rejects.toBeInstanceOf(NotFound);
  });

  it("o membro vê a página", async () => {
    client = {};
    state = { ok: true, swap: { windowOpen: false } };
    await expect(render()).resolves.toBe("página");
  });

  it("se a leitura falhar, a página mostra o erro (não é 404)", async () => {
    client = {};
    state = { ok: false };
    await expect(render()).resolves.toBe("página");
  });
});
