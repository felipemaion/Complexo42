// Os pontos de outra pessoa (#32): 404 para quem não alcança nada; o líder da casa vê o aviso de que é só uma parte; a
// correção só aparece no lançamento que o banco deixa corrigir e em que ainda resta o que tirar.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const P = "00000000-0000-4000-8000-000000000001";
const reads = vi.hoisted(() => ({ access: vi.fn(), entries: vi.fn(), houses: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
}));
vi.mock("@/server/auth/session", () => ({ requireUserClient: async () => ({ user: { id: "u" } }) }));
vi.mock("@/server/crypto", () => ({ decryptField: async () => "x" }));
vi.mock("@/modules/houses", () => ({ sessionHouseClient: async () => ({}) }));
vi.mock("@/modules/teams", () => ({ isUuid: (id: unknown) => typeof id === "string" && id.length === 36 }));
vi.mock("@/modules/public-profile", () => ({ readPublicProfile: async () => ({ name: "Ana Teste" }) }));
vi.mock("../../../pontos/actions", () => ({ adjustPointsAction: async () => {} }));
// O extrato é um componente assíncrono: aqui a página só o chama; os testes dele usam o de verdade.
vi.mock("../../../pontos/statement", () => ({ PointsStatement: () => null }));
vi.mock("../../../tarefas/actions", () => ({ workAction: async () => {} }));
vi.mock("@/modules/points", async () => ({
  ...(await import("@/modules/points/domain/points")),
  readPointsAccess: reads.access, readPersonPoints: reads.entries, readPointsByHouse: reads.houses,
}));

const { default: PersonPointsPage } = await import("./page");
const { PointsStatement } = await vi.importActual<typeof import("../../../pontos/statement")>("../../../pontos/statement");
const page = async (query: Record<string, string> = {}, id = P) => renderToStaticMarkup(await PersonPointsPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve(query) }));
const statement = async (before: number | null = null) =>
  renderToStaticMarkup(await PointsStatement({ client: {} as never, person: P, before, path: `/pessoas/${P}/pontos`, empty: "vazio" }));
const entry = (over: object = {}) => ({
  id: 7, points: 20, reason: "course", elective: false, house: null, title: "Gestão de crise", adjustmentReason: null, canAdjust: false,
  createdAt: "2026-12-22T12:00:00Z", remaining: 20, ...over,
});

beforeEach(() => {
  reads.access.mockReset().mockResolvedValue("full");
  reads.houses.mockReset().mockResolvedValue([{ house: null, points: 20, elective: 0 }]);
  reads.entries.mockReset().mockResolvedValue({ entries: [entry()], older: null });
});

describe("página dos pontos de uma pessoa", () => {
  it("quem não alcança nada, ou id torto: 404", async () => {
    reads.access.mockResolvedValue("none");
    await expect(page()).rejects.toThrow("NOT_FOUND");
    await expect(page({}, "x")).rejects.toThrow("NOT_FOUND");
    expect(reads.entries).not.toHaveBeenCalled();
  });

  it("a própria pessoa vai para Meus pontos", async () => {
    reads.access.mockResolvedValue("own");
    await expect(page()).rejects.toThrow("redirect:/pontos");
  });

  it("sem conseguir conferir: avisa a falha, não diz que não há pontos", async () => {
    reads.access.mockResolvedValue("failed");
    expect(await page()).toContain("Não foi possível carregar os pontos");
  });

  it("mostra o nome; o aviso de parte só para quem vê parte; o erro vem de lista fechada", async () => {
    const full = await page();
    expect(full).toContain("Ana Teste");
    expect(full).not.toContain("só os pontos que você pode acompanhar");
    reads.access.mockResolvedValue("partial");
    expect(await page()).toContain("só os pontos que você pode acompanhar");
    expect(await page({ erro: "constructor" })).not.toContain('role="alert"');
    expect(await page({ erro: "forbidden" })).toContain('role="alert"');
  });
});

describe("extrato", () => {
  it("sem permissão de corrigir, ou sem nada a tirar, não há formulário", async () => {
    expect(await statement()).not.toContain("Tirar pontos");
    reads.entries.mockResolvedValue({ entries: [entry({ canAdjust: true, remaining: 0 })], older: null });
    expect(await statement()).not.toContain("Tirar pontos");
  });

  it("corrigir: no máximo o que resta, com o motivo da lista", async () => {
    reads.entries.mockResolvedValue({ entries: [entry({ canAdjust: true, remaining: 15 })], older: null });
    const html = await statement();
    expect(html).toContain("Quantos pontos tirar (1 a 15)");
    expect(html).toContain('max="15"');
    expect(html).toContain("Depois da correção: 15 pontos");
    expect(html).toContain('value="duplicate"');
  });

  it("a correção aparece com o sinal e o motivo", async () => {
    reads.entries.mockResolvedValue({ entries: [entry({ points: -5, reason: "adjustment", adjustmentReason: "error", remaining: null })], older: null });
    const html = await statement();
    expect(html).toContain("−5 pontos");
    expect(html).toContain("Correção: lançado por engano");
  });

  it("páginas: leva ao mais antigo e volta", async () => {
    reads.entries.mockResolvedValue({ entries: [entry()], older: 7 });
    expect(await statement()).toContain("?antes=7");
    expect(await statement(9)).toContain("Ver os mais novos");
  });

  it("vazio e falha são textos diferentes", async () => {
    reads.houses.mockResolvedValue([]);
    reads.entries.mockResolvedValue({ entries: [], older: null });
    expect(await statement()).toContain("vazio");
    reads.entries.mockResolvedValue(null);
    expect(await statement()).toContain('role="alert"');
  });
});
