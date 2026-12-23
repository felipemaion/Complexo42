// A lista dos pedidos de remanejamento (#753): 404 para quem não é gestor; a fila de decisões e os pedidos de quem abre.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const P = "00000000-0000-4000-8000-000000000001";
const R = "00000000-0000-4000-8000-000000000003";
const state = vi.hoisted(() => ({ manager: true, toDecide: [] as unknown, mine: [] as unknown }));

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NOT_FOUND"); } }));
vi.mock("@/server/auth/session", () => ({ requireUserClient: async () => ({ user: { id: "u" }, client: {} }) }));
vi.mock("@/server/crypto", () => ({ decryptField: async () => "x" }));
vi.mock("@/modules/access", () => ({ COORDINATION_PATH: "/coordenacao", readCoordinationMenu: async () => ({ waitlist: state.manager }) }));
vi.mock("@/modules/houses", () => ({ sessionHouseClient: async () => ({}) }));
vi.mock("./actions", () => ({ refuseRelocationAction: async () => {}, cancelRelocationAction: async () => {} }));
vi.mock("@/modules/regions", async () => ({
  ...(await import("@/modules/regions/domain/relocation")),
  ...(await import("@/modules/regions/domain/relocation-request")),
  readRelocationsToDecide: async () => state.toDecide,
  readMyRelocationRequests: async () => state.mine,
}));

const { default: Page } = await import("./page");
const render = async (query: Record<string, string> = {}) => renderToStaticMarkup(await Page({ searchParams: Promise.resolve(query) }));
const waiting = { id: R, personId: P, name: "Ana Teste", from: "Região A", toId: "b", to: "Região B", reason: "house_balance", note: null, requester: "Bia Coordenação", createdAt: "2026-12-22T15:00:00Z", expiresAt: "2027-01-05T15:00:00Z" };
const own = { id: R, name: "Ana Teste", from: "Região A", to: "Região B", reason: "house_balance", note: null, status: "pending", createdAt: "2026-12-22T15:00:00Z", closedAt: null };

beforeEach(() => Object.assign(state, { manager: true, toDecide: [], mine: [] }));

describe("Pedidos de remanejamento", () => {
  it("quem não é gestor recebe 404", async () => {
    state.manager = false;
    await expect(render()).rejects.toThrow("NOT_FOUND");
  });

  it("a fila mostra a pessoa, o caminho, o motivo, quem pediu e o prazo; aprovar leva à confirmação", async () => {
    state.toDecide = [waiting];
    const html = await render();
    expect(html).toContain("De Região A para Região B");
    expect(html).toContain("Motivo: Equilibrar as casas entre as regionais");
    expect(html).toContain("Pedido por Bia Coordenação em 22/12/2026. Vale até 05/01/2027.");
    expect(html).toContain(`href="/coordenacao/pessoas/${P}/remanejar?pedido=${R}"`);
    expect(html).toContain('aria-label="Recusar: Ana Teste"');
  });

  it("outro motivo mostra o texto escrito, escapado", async () => {
    state.toDecide = [{ ...waiting, reason: "other", note: "Turno <b>novo</b>" }];
    expect(await render()).toContain("Motivo: Turno &lt;b&gt;novo&lt;/b&gt;");
  });

  it("quem só pediu vê os seus pedidos, sem a seção de decisões vazia; só o pendente pode ser cancelado", async () => {
    state.mine = [own, { ...own, id: P, name: null, status: "approved" }];
    const html = await render();
    expect(html).not.toContain('data-testid="relocations-to-decide"');
    expect(html).toContain("Aguardando decisão");
    expect(html).toContain("Pessoa já remanejada");
    expect(html.match(/Cancelar pedido: /g)).toHaveLength(1);
  });

  it("sem nada, diz que não há pedido; falha de leitura não vira lista vazia", async () => {
    expect(await render()).toContain("Nenhum pedido esperando sua decisão.");
    state.toDecide = null;
    expect(await render()).toContain("Não foi possível carregar os pedidos agora.");
  });

  it("o resultado da ação aparece; código desconhecido não", async () => {
    expect(await render({ feito: "refused" })).toContain("Pedido recusado.");
    expect(await render({ erro: "closed" })).toContain("Este pedido já foi encerrado.");
    expect(await render({ erro: "x" })).not.toContain('role="alert"');
  });
});
