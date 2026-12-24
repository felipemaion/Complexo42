// Séries que a Nacional confere (#823): só a Nacional abre; a lista mostra o que cada líder espera, e a página da trilha só abre
// para quem está na lista.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { instance } from "@config/instance";

const A = "00000000-0000-4000-8000-000000000001";
const B = "00000000-0000-4000-8000-000000000002";
const state = vi.hoisted(() => ({ scopes: [] as unknown, people: [] as unknown, alone: false, opened: [] as string[], items: [] as unknown[], links: [] as unknown[] }));

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NOT_FOUND"); }, redirect: () => {} }));
vi.mock("@/server/auth/session", () => ({ requireUserClient: async () => ({ user: { id: "u" }, client: {} }) }));
vi.mock("@/modules/navigation/server", () => ({ readCoordinationScopes: async () => state.scopes }));
vi.mock("./actions", () => ({ setLeaderSeriesAction: async () => {}, reviewLeaderItemAction: async () => {}, setLeaderVideoAction: async () => {} }));
vi.mock("@/modules/houses", async (original) => ({
  ...(await original<typeof import("@/modules/houses")>()),
  sessionHouseClient: async () => ({}),
  coordinationViewDeps: () => ({ crypto: {} }),
  readNationalSeries: async () => state.people,
  readOwnSeriesUnreviewable: async () => state.alone,
  readSeriesTrail: async (_: unknown, id: string) => (state.opened.push(id), { dueAt: "", finalAt: "", videoUrl: null, items: state.items, links: state.links }),
}));

const { default: Page } = await import("./page");
const { default: PersonPage } = await import("./[pessoa]/page");
const text = instance.series.national;
const render = async (query: Record<string, string> = {}) => renderToStaticMarkup(await Page({ searchParams: Promise.resolve(query) }));
const open = async (pessoa: string) => renderToStaticMarkup(await PersonPage({ params: Promise.resolve({ pessoa }), searchParams: Promise.resolve({}) }));
const scope = (kind: string, href: string) => ({ kind, href, title: "t", unitId: "u", houseKey: null, hasQuestionnaireDelegation: false });
const soon = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString();
const house = instance.houses[0]!;
const waiting = { id: A, name: "Ana Teste", house: house.id, unit: "Estado A", leads: true, level: "d", pending: { delivered: 2, overdue: true, hasVideo: false, eraseAt: soon } };
const promoted = { id: B, name: null, house: house.id, unit: "Estado B", leads: false, level: "c", pending: null };

beforeEach(() => Object.assign(state, { scopes: [scope("national", "/coordenacao/nacional")], people: [waiting, promoted], alone: false, opened: [], items: [], links: [] }));

describe("Séries que a Nacional confere", () => {
  it.each([
    ["state", "/coordenacao/estadual/sp"],
    ["region", "/coordenacao/regional/u"],
    ["monitoring", "/coordenacao/monitoria/u"],
    ["house", "/coordenacao/casa/x/u"],
  ])("%s recebe 404 nas duas telas, e nada é lido", async (kind, href) => {
    state.scopes = [scope(kind, href)];
    await expect(render()).rejects.toThrow("NOT_FOUND");
    await expect(open(A)).rejects.toThrow("NOT_FOUND");
    expect(state.opened).toEqual([]);
  });

  it("mostra a casa, a unidade, a série e o que espera conferência, com a data", async () => {
    const html = await render();
    expect(html).toContain("Ana Teste");
    expect(html).toContain(text.leads.replace("{house}", house.name).replace("{unit}", "Estado A"));
    expect(html).toContain("Conferir trilha (2 para confirmar)");
    expect(html).toContain("Fora do prazo da trilha.");
    expect(html).toContain("Falta informar o vídeo da análise.");
    expect(html).toContain("Depois disso, o envio é apagado.");
    expect(html).toContain(`href="/coordenacao/series/${A}"`);
  });

  it("fora da primeira série há a mudança de série e o caminho para os links guardados", async () => {
    const html = await render();
    expect(html).toContain(`href="/coordenacao/series/${B}"`);
    expect(html).toContain(`id="serie-${B}"`);
  });

  it("lista vazia e falha de leitura têm textos diferentes; o resultado da ação aparece", async () => {
    state.people = [];
    expect(await render()).toContain(text.empty);
    state.people = null;
    expect(await render()).toContain(text.failed);
    expect(await render({ serie: "1" })).toContain("Série alterada.");
    expect(await render({ erro_serie: "x" })).toContain(instance.series.text.errors.failed);
  });

  it("a trilha só abre para quem está na lista; abrir é a leitura registrada", async () => {
    expect(await open(A)).toContain("Trilha de Ana Teste");
    await expect(open("00000000-0000-4000-8000-000000000009")).rejects.toThrow("NOT_FOUND");
    expect(state.opened).toEqual([A]);
  });

  it("fora da primeira série, mostra os links confirmados e nada para conferir (#762, 6.2 A)", async () => {
    const step = (item: string, status: string) => ({ item, status, returnReason: null, columns: [], analysis: null, profileReason: null, keepUntil: null });
    state.items = [step("networks", "approved"), step("analysis", "delivered")];
    state.links = [{ network: "youtube", url: "https://youtube.com/@exemplo" }];
    const html = await open(B);
    expect(html).toContain('href="https://youtube.com/@exemplo"');
    expect(html).toContain(instance.series.trail.text.linksKept);
    expect(html).not.toContain('data-testid="review-analysis"');
    expect(html).not.toContain(instance.series.trail.text.returnLabel);
    expect(html).not.toContain(instance.series.trail.text.videoField);
    expect(await open(A)).toContain(instance.series.trail.text.returnLabel);
  });

  it("o membro sem líder da casa aparece com a casa e a unidade, sem dizer que lidera (#828)", async () => {
    state.people = [{ ...promoted, name: "Bia Teste" }];
    const html = await render();
    expect(html).toContain(text.member.replace("{house}", house.name).replace("{unit}", "Estado B"));
    expect(html).not.toContain(text.leads.split("{")[0]!);
  });

  it("20 por página; a busca acha por nome, casa ou unidade na lista inteira", async () => {
    const id = (n: number) => `00000000-0000-4000-8000-0000000001${String(n).padStart(2, "0")}`;
    state.people = Array.from({ length: 25 }, (_, n) => ({ ...promoted, id: id(n), name: `Pessoa ${n}`, unit: n === 24 ? "Região Única" : "Estado B" }));
    const count = (html: string) => html.match(/data-testid="series-person"/g)?.length ?? 0;
    expect(count(await render())).toBe(20);
    expect(count(await render({ pagina: "2" }))).toBe(5);
    const html = await render({ q: "regiao unica" });
    expect(count(html)).toBe(1);
    expect(html).toContain("Pessoa 24");
    expect(await render({ q: "ninguém" })).toContain(text.searchEmpty);
  });

  it("quem ninguém pode conferir é avisado de que falta outro gestor nacional (#828)", async () => {
    expect(await render()).not.toContain('data-testid="series-alone"');
    state.alone = true;
    const html = await render();
    expect(html).toContain(text.alone);
    expect(html).toContain('href="/coordenacao/papeis"');
  });
});
