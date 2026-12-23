// A tela "Remanejar" (#743, ADR 0028 §6): 404 para quem não pode; o papel na origem impede e diz qual; o destino
// escolhido leva à confirmação, com a pessoa, a origem e o destino; os destinos vêm agrupados por estado.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const P = "00000000-0000-4000-8000-000000000001";
const B = "00000000-0000-4000-8000-000000000002";
const R = "00000000-0000-4000-8000-000000000003";
const reads = vi.hoisted(() => ({ options: vi.fn(), preview: vi.fn(), queue: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NOT_FOUND"); }, redirect: (to: string) => { throw new Error(`REDIRECT ${to}`); } }));
vi.mock("@/server/auth/session", () => ({ requireUserClient: async () => ({}) }));
vi.mock("@/server/crypto", () => ({ decryptField: async () => "x" }));
vi.mock("@/modules/houses", () => ({ sessionHouseClient: async () => ({}) }));
vi.mock("./actions", () => ({ relocateAction: async () => {} }));
vi.mock("@/modules/regions", async () => {
  const domain = await import("@/modules/regions/domain/relocation");
  const requests = await import("@/modules/regions/domain/relocation-request");
  return { ...domain, ...requests, readRelocationOptions: reads.options, readRelocationPreview: reads.preview, readRelocationsToDecide: reads.queue };
});

const { default: RelocatePage } = await import("./page");
const render = async (query: Record<string, string> = {}) =>
  renderToStaticMarkup(await RelocatePage({ params: Promise.resolve({ id: P }), searchParams: Promise.resolve(query) }));
const options = (extra: object = {}) => ({
  ok: true,
  options: {
    name: "Ana Teste",
    current: "Região A",
    blockingRole: null,
    groups: [
      { state: "SP", targets: [{ id: "s", name: "São Paulo", isState: true }, { id: B, name: "Região B", isState: false }] },
      { state: "MG", targets: [{ id: "c", name: "Região C", isState: false }] },
    ],
    ...extra,
  },
});

beforeEach(() => {
  reads.options.mockReset();
  reads.queue.mockReset();
  reads.preview.mockReset().mockResolvedValue({ team: null, leavesTeam: false, openTasks: 0 });
});

describe("tela Remanejar", () => {
  it("quem não pode remanejar recebe 404", async () => {
    reads.options.mockResolvedValue({ ok: false, error: "forbidden" });
    await expect(render()).rejects.toThrow("NOT_FOUND");
  });

  it("mostra a pessoa, a unidade atual e os destinos agrupados por estado", async () => {
    reads.options.mockResolvedValue(options());
    const html = await render();
    expect(html).toContain("Ana Teste");
    expect(html).toContain("Região A");
    expect(html).toContain('<optgroup label="São Paulo">');
    expect(html).toContain('<optgroup label="MG">');
    expect(html).toContain("São Paulo (o estado, sem regional)");
    expect(html).toContain('<option value="" disabled="" selected="">Escolha a regional</option>');
    expect(html).not.toContain('data-testid="relocation-confirm"');
  });

  it("o destino escolhido leva à confirmação", async () => {
    reads.options.mockResolvedValue(options());
    const html = await render({ para: B });
    expect(html).toContain('data-testid="relocation-confirm"');
    expect(html).toContain("Ana Teste sai de Região A e passa a atuar em Região B.");
    expect(html).toContain(`name="para" value="${B}"`);
    expect(html).not.toContain('data-testid="relocation-team"');
  });

  it("a confirmação diz se a pessoa sai da equipe e quantas tarefas ficam sem responsável", async () => {
    reads.options.mockResolvedValue(options());
    reads.preview.mockResolvedValue({ team: "Equipe Leste", leavesTeam: true, openTasks: 2 });
    const html = await render({ para: B });
    expect(reads.preview).toHaveBeenCalledWith(expect.anything(), P, B);
    expect(html).toContain("Sai da equipe Equipe Leste.");
    expect(html).toContain("2 tarefas abertas da pessoa nessa equipe ficam sem responsável.");
    reads.preview.mockResolvedValue({ team: "Equipe Leste", leavesTeam: true, openTasks: 1 });
    expect(await render({ para: B })).toContain("1 tarefa aberta da pessoa nessa equipe fica sem responsável.");
    reads.preview.mockResolvedValue({ team: "Equipe Leste", leavesTeam: true, openTasks: 0 });
    expect(await render({ para: B })).not.toContain("nessa equipe");
  });

  it("a equipe que continua aceitando a pessoa: ela fica", async () => {
    reads.options.mockResolvedValue(options());
    reads.preview.mockResolvedValue({ team: "Equipe Estadual", leavesTeam: false, openTasks: 3 });
    const html = await render({ para: B });
    expect(html).toContain("Continua na equipe Equipe Estadual, que aceita a unidade nova.");
    expect(html).not.toContain("nessa equipe");
  });

  it("destino fora da lista volta para a escolha", async () => {
    reads.options.mockResolvedValue(options());
    expect(await render({ para: "00000000-0000-4000-8000-00000000ffff" })).toContain('data-testid="relocation-pick"');
  });

  it("papel na origem impede, diz qual e não oferece destino", async () => {
    reads.options.mockResolvedValue(options({ blockingRole: "house_coordinator" }));
    const html = await render({ para: B });
    expect(html).toContain("papel de líder de casa");
    expect(html).not.toContain("<select");
    expect(html).not.toContain('data-testid="relocation-confirm"');
  });

  it("depois de gravar, o aviso de pronto; mesmo sem escopo sobre a pessoa", async () => {
    reads.options.mockResolvedValue({ ok: false, error: "forbidden" });
    const html = await render({ ok: "1" });
    expect(html).toContain('data-testid="relocation-done"');
    expect(html).toContain("o remanejamento foi gravado");
  });

  it("o erro da gravação aparece, e o papel só se for conhecido", async () => {
    reads.options.mockResolvedValue(options());
    expect(await render({ erro: "role", papel: "monitor" })).toContain("papel de monitor");
    expect(await render({ erro: "role", papel: "<x>" })).toContain("Esta pessoa tem um papel na unidade atual");
    expect(await render({ erro: "outro" })).not.toContain('data-testid="relocation-error"');
  });

  it("aprovando um pedido (#753), a confirmação usa o destino do pedido, não o da URL, e leva o pedido", async () => {
    reads.options.mockResolvedValue(options());
    reads.queue.mockResolvedValue([{ id: R, personId: P, toId: B, reason: "team_size" }]);
    const html = await render({ pedido: R, para: "c" });
    expect(html).toContain("passa a atuar em Região B.");
    expect(html).toContain(`name="pedido" value="${R}"`);
    expect(html).toContain("Aprovar e remanejar");
    expect(html).toContain("Motivo: Completar equipe em outra regional");
    expect(html).not.toContain("Escolher outro destino");
  });

  it("pedido fora da fila, ou de outra pessoa, volta à lista", async () => {
    reads.options.mockResolvedValue(options());
    reads.queue.mockResolvedValue([]);
    await expect(render({ pedido: R })).rejects.toThrow("REDIRECT /coordenacao/remanejamentos?erro=closed");
    reads.queue.mockResolvedValue([{ id: R, personId: B, toId: B, reason: "team_size" }]);
    await expect(render({ pedido: R })).rejects.toThrow("REDIRECT /coordenacao/remanejamentos?erro=closed");
    reads.queue.mockResolvedValue(null);
    await expect(render({ pedido: R })).rejects.toThrow("REDIRECT /coordenacao/remanejamentos?erro=failed");
  });
});
