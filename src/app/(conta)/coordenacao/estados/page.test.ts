// Tela da coordenação estadual (#541): só a coordenação nacional abre. O gestor estadual (ou sem escopo) vai para a
// coordenação antes de qualquer leitura dos estados; se a leitura recusar (null), também.
import { describe, expect, it, vi } from "vitest";

const ME = "0b6f2d4e-3c1a-4f8e-9d2b-7a5c6e1f0a93";
let scopes: { kind: string }[] | null = [];
let screen: unknown[] | null = [];
const reads: unknown[] = [];

class Redirected extends Error {}

vi.mock("server-only", () => ({}));
vi.mock("@/server/auth/session", () => ({ requireUserClient: async () => ({ user: { id: ME }, client: {} }) }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Redirected(url);
  },
}));
vi.mock("@/modules/navigation/server", () => ({ readCoordinationScopes: async () => scopes }));
vi.mock("@/modules/regions", async (original) => ({
  ...(await original<typeof import("@/modules/regions")>()),
  readStateCoordination: async (...args: unknown[]) => (reads.push(args), screen),
  BrazilMapSvg: () => null,
}));
vi.mock("./actions", () => ({ nameStateCoordinatorAction: async () => ({ status: "idle" }), revokeStateCoordinatorAction: async () => {} }));

const { default: StatesPage } = await import("./page");

async function redirectOf(): Promise<string | null> {
  try {
    await StatesPage({ searchParams: Promise.resolve({}) });
    return null;
  } catch (err) {
    if (err instanceof Redirected) return err.message;
    throw err;
  }
}

describe("tela /coordenacao/estados", () => {
  it("o gestor estadual vai para a coordenação, sem ler os estados", async () => {
    reads.length = 0;
    scopes = [{ kind: "state" }];
    expect(await redirectOf()).toBe("/coordenacao");
    expect(reads).toEqual([]);
  });

  it("sem escopo (ou leitura dos escopos falhou): coordenação", async () => {
    scopes = null;
    expect(await redirectOf()).toBe("/coordenacao");
  });

  it("a leitura recusa (null) mesmo com o escopo na navegação: coordenação", async () => {
    scopes = [{ kind: "national" }];
    screen = null;
    expect(await redirectOf()).toBe("/coordenacao");
  });

  it("a nacional abre a tela, e a leitura recebe o id de quem está logado", async () => {
    reads.length = 0;
    scopes = [{ kind: "national" }];
    screen = [];
    expect(await redirectOf()).toBeNull();
    expect(reads).toEqual([[{}, ME]]);
  });
});
