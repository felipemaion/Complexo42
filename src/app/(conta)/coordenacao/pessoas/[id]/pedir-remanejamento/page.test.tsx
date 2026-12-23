// A tela "Pedir remanejamento" (#753): 404 para quem não pode; o formulário com destino e motivo; o que impede o pedido.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const P = "00000000-0000-4000-8000-000000000001";
const read = vi.hoisted(() => vi.fn());

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NOT_FOUND"); } }));
vi.mock("@/server/auth/session", () => ({ requireUserClient: async () => ({}) }));
vi.mock("@/server/crypto", () => ({ decryptField: async () => "x" }));
vi.mock("@/modules/houses", () => ({ sessionHouseClient: async () => ({}) }));
vi.mock("./actions", () => ({ requestRelocationAction: async () => {} }));
vi.mock("@/modules/regions", async () => ({
  ...(await import("@/modules/regions/domain/relocation")),
  ...(await import("@/modules/regions/domain/relocation-request")),
  readRelocationRequestOptions: read,
}));

const { default: Page } = await import("./page");
const render = async (query: Record<string, string> = {}) =>
  renderToStaticMarkup(await Page({ params: Promise.resolve({ id: P }), searchParams: Promise.resolve(query) }));
const options = (extra: object = {}) => ({
  ok: true,
  options: { name: "Ana Teste", current: "Região A", blockingRole: null, hasPending: false, groups: [{ state: "SP", targets: [{ id: "b", name: "Região B", isState: false }] }], ...extra },
});

beforeEach(() => read.mockReset());

describe("tela Pedir remanejamento", () => {
  it("quem não pode pedir recebe 404", async () => {
    read.mockResolvedValue({ ok: false, error: "forbidden" });
    await expect(render()).rejects.toThrow("NOT_FOUND");
  });

  it("mostra a pessoa, os destinos e os cinco motivos", async () => {
    read.mockResolvedValue(options());
    const html = await render();
    expect(html).toContain("Ana Teste");
    expect(html).toContain('<option value="b">Região B</option>');
    expect(html.match(/type="radio"/g)).toHaveLength(5);
    expect(html).toContain("Não inclua dados pessoais");
  });

  it("com pedido pendente ou papel na origem, diz por quê e não oferece o formulário", async () => {
    read.mockResolvedValue(options({ hasPending: true }));
    const pending = await render({ erro: "exists" });
    expect(pending).not.toContain("<select");
    expect(pending.match(/Já existe um pedido aguardando decisão/g)).toHaveLength(1);
    read.mockResolvedValue(options({ blockingRole: "monitor" }));
    expect(await render()).toContain("papel de monitor");
  });

  it("falha de leitura e erro da gravação aparecem", async () => {
    read.mockResolvedValue({ ok: false, error: "failed" });
    expect(await render()).toContain("Não deu certo agora.");
    read.mockResolvedValue(options());
    expect(await render({ erro: "invalid" })).toContain("Escolha a regional e o motivo de novo.");
  });
});
