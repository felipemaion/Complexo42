// Missões abertas (#678, #812): 20 por página, busca por missão, equipe ou unidade, e o filtro das entregas; os três
// convivem no endereço. A ordem vale para a lista inteira, antes do corte em páginas.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OpenMission } from "@/modules/team-work";

type Task = { teamId: string; missionId: string; status: string; assigneeId: string | null };
const state = vi.hoisted(() => ({ work: null as unknown }));

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NOT_FOUND"); } }));
vi.mock("@/server/auth/session", () => ({ requireUserClient: async () => ({ user: { id: "eu" }, client: {} }) }));
vi.mock("@/modules/houses", () => ({ sessionHouseClient: async () => ({}) }));
vi.mock("@/modules/navigation", async () => import("@/modules/navigation/domain/scope-param"));
vi.mock("@/modules/navigation/server", () => ({ readCoordinationScopes: async () => [] }));
vi.mock("@/modules/teams", async () => ({
  ...(await import("@/modules/teams/domain/team-page")),
  readManagedTeams: async () => ({ parents: [], teams: [{ id: "a", name: "Equipe Ação", parentName: "Região Sul" }, { id: "b", name: "Equipe Beta", parentName: "Região Norte" }] }),
}));
vi.mock("@/modules/team-work", async () => ({
  ...(await import("@/modules/team-work/domain/missions-overview")),
  readMyTeams: async () => [],
  readOpenWork: async () => state.work,
}));

const { default: Page } = await import("./page");
const render = async (query: Record<string, string | string[]> = {}) => renderToStaticMarkup(await Page({ searchParams: Promise.resolve(query) })).replaceAll("&amp;", "&");
const titles = (html: string) => [...html.matchAll(/#missao-(\w+)"/g)].map((match) => match[1]);

/** 45 missões, por prazo: m01 a m45; as pares são da Equipe Beta. A m45, a de prazo mais distante, tem entrega. */
const missions: OpenMission[] = Array.from({ length: 45 }, (_, i) => {
  const n = String(i + 1).padStart(2, "0");
  return { id: `m${n}`, title: `Mutirão ${n}`, teamId: (i + 1) % 2 ? "a" : "b", dueOn: `2027-${i < 28 ? "03" : "04"}-${String((i % 28) + 1).padStart(2, "0")}` };
});
const delivered: Task = { teamId: "a", missionId: "m45", status: "delivered", assigneeId: "outra" };

beforeEach(() => Object.assign(state, { work: { missions, tasks: [delivered] } }));

describe("Missões abertas das equipes", () => {
  it("20 por página; a que tem entrega para aprovar vem na primeira, mesmo com o prazo mais distante", async () => {
    const first = titles(await render());
    expect(first).toHaveLength(20);
    expect(first.slice(0, 2)).toEqual(["m45", "m01"]);
    const all = [...first, ...titles(await render({ pagina: "2" })), ...titles(await render({ pagina: "3" }))];
    expect(new Set(all).size).toBe(45);
  });

  it("o paginador diz onde se está e aparece no topo e no fim", async () => {
    const html = await render({ pagina: "2" });
    expect(html.match(/Página 2 de 3/g)).toHaveLength(2);
    expect(html).toContain('aria-label="Páginas de missões, no topo"');
    expect(html).toContain('href="/coordenacao/missoes"');
    expect(html).toContain('href="/coordenacao/missoes?pagina=3"');
  });

  it("página fora do intervalo é a última; inválida ou repetida, a primeira", async () => {
    expect(titles(await render({ pagina: "99" }))).toHaveLength(5);
    expect(titles(await render({ pagina: "abc" }))[0]).toBe("m45");
    expect(titles(await render({ pagina: ["2", "3"] }))[0]).toBe("m45");
  });

  it("a busca acha pelo título, pela equipe e pela unidade, sem ligar para acento nem caixa", async () => {
    expect(titles(await render({ q: "MUTIRAO 07" }))).toEqual(["m07"]);
    expect(await render({ q: "equipe acao" })).toContain("Missões encontradas: 23");
    expect(await render({ q: "regiao norte" })).toContain("Missões encontradas: 22");
  });

  it("a página guarda a busca; buscar volta para a primeira página", async () => {
    const html = await render({ q: "beta", pagina: "2" });
    expect(titles(html)).toHaveLength(2);
    expect(html).toContain('href="/coordenacao/missoes?q=beta"');
    expect(html).not.toContain('name="pagina"');
  });

  it("filtro, busca e página convivem: o filtro guarda a busca, a busca guarda o filtro", async () => {
    const html = await render({ aprovar: "1", q: "mutirão" });
    expect(titles(html)).toEqual(["m45"]);
    expect(html).toContain('<input type="hidden" name="aprovar" value="1"/>');
    expect(html).toContain(`href="/coordenacao/missoes?q=${encodeURIComponent("mutirão")}"`);
    expect(html).toContain('href="/coordenacao/missoes?aprovar=1"');
    expect(await render({ q: "beta" })).toContain('href="/coordenacao/missoes?aprovar=1&q=beta"');
  });

  it("busca sem resultado diz isso e oferece limpar; com o filtro, diz que faltou entrega", async () => {
    const none = await render({ q: "nada disso" });
    expect(none).toContain("Nenhuma missão encontrada.");
    expect(none).toContain("Limpar busca");
    expect(await render({ aprovar: "1", q: "beta" })).toContain("Nenhuma missão com entrega para aprovar nesta busca.");
  });

  it("uma página só não mostra paginador; sem missão nenhuma, nem busca", async () => {
    state.work = { missions: missions.slice(0, 20), tasks: [] };
    expect(await render()).not.toContain("Páginas de missões");
    expect(await render({ aprovar: "1" })).toContain("Nenhuma entrega esperando sua aprovação.");
    state.work = { missions: [], tasks: [] };
    const empty = await render();
    expect(empty).toContain("Nenhuma missão aberta.");
    expect(empty).not.toContain('role="search"');
  });

  it("cada missão é uma linha: o número de tarefas e a marca de aprovar só aparecem quando há o que mostrar (#815)", async () => {
    state.work = { missions: missions.slice(0, 2), tasks: [{ ...delivered, missionId: "m02" }, { ...delivered, missionId: "m02", status: "todo" }] };
    const [first, second] = (await render()).split('data-testid="open-mission"').slice(1);
    expect(first).toContain("Equipe Beta · Região Norte · Prazo: 02/03/2027 · Tarefas não aprovadas: 2");
    expect(first).toContain("Para aprovar: 1");
    expect(second).toContain("Equipe Ação · Região Sul · Prazo: 01/03/2027");
    expect(second).not.toContain("não aprovadas");
    expect(second).not.toContain("Para aprovar");
  });

  it("falha de leitura vira aviso, não lista vazia", async () => {
    state.work = null;
    const html = await render();
    expect(html).toContain('role="alert"');
    expect(html).not.toContain("Nenhuma missão aberta.");
  });
});
