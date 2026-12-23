import { describe, expect, it } from "vitest";
import { buildNewsFeed, safeNewsLink } from "./news-feed";

// A área única de novidades (ADR 0022): primeiro os avisos derivados do estado (a atividade da Nacional por entregar,
// a troca de equipe, a troca de casa), cada um some quando o estado muda; depois, as publicadas ainda não lidas, no
// máximo 5. Sem duplicar estado: tudo vem das leituras que já existem.
const item = (n: number, link: string | null = null) => ({ id: `id-${n}`, title: `T${n}`, body: `B${n}`, link, publishedAt: "2026-11-28T10:00:00Z" });
const none = { national: [], teamSwap: null, windowOpen: false, items: [] } as const;
const activity = { id: "a1", title: "Relatório do mês", dueOn: "2026-12-20" };

describe("buildNewsFeed", () => {
  it("nada derivado e nada publicado: vazio (a área some)", () => {
    expect(buildNewsFeed(none)).toEqual([]);
  });

  it("a ordem é fixa: a Nacional, a troca de equipe, a troca de casa e então as publicadas", () => {
    const feed = buildNewsFeed({ national: [activity], teamSwap: "open", windowOpen: true, items: [item(1)] });
    expect(feed.map((entry) => entry.kind)).toEqual(["national", "team_swap", "house_window", "news"]);
    expect(feed[0]).toEqual({ kind: "national", activities: [activity] });
    expect(feed[1]).toEqual({ kind: "team_swap", state: "open" });
  });

  it("a leitura das atividades falhou: o aviso da Nacional fica, sem lista (a tela avisa a falha em vez de sumir)", () => {
    expect(buildNewsFeed({ ...none, national: null })).toEqual([{ kind: "national", activities: null }]);
  });

  it("o pedido de troca de equipe aguardando vira o aviso de pedido", () => {
    expect(buildNewsFeed({ ...none, teamSwap: "pending" })).toEqual([{ kind: "team_swap", state: "pending" }]);
  });

  it("janela de casa aberta sozinha: só o aviso dela", () => {
    expect(buildNewsFeed({ ...none, windowOpen: true }).map((entry) => entry.kind)).toEqual(["house_window"]);
  });

  it("o remanejamento recente vem primeiro, com a unidade e a data, sem quem remanejou (#743)", () => {
    const relocation = { unit: "Região B", at: "2026-12-18T10:00:00+00:00" };
    const feed = buildNewsFeed({ ...none, teamSwap: "open", relocation });
    expect(feed[0]).toEqual({ kind: "relocation", unit: "Região B", at: "2026-12-18T10:00:00+00:00" });
    expect(feed.map((entry) => entry.kind)).toEqual(["relocation", "team_swap"]);
  });

  it("os cursos abertos de outras casas vêm depois dos avisos e antes das publicadas, no máximo 3 (#746)", () => {
    const invite = (id: string) => ({ id, title: `Curso ${id}`, house: "casa-b", format: "video" as const, dueOn: "2027-01-20", place: null, startsAt: null, endsAt: null, points: 0, badgeName: null });
    const feed = buildNewsFeed({ ...none, windowOpen: true, courses: ["a", "b", "c", "d", "e"].map(invite), items: [item(1)] });
    expect(feed.map((entry) => entry.kind)).toEqual(["house_window", "courses", "news"]);
    expect(feed[1]).toEqual({ kind: "courses", courses: ["a", "b", "c"].map(invite), more: 2 });
    expect(buildNewsFeed({ ...none, courses: [] })).toEqual([]);
  });

  it("no máximo 5 publicadas", () => {
    const feed = buildNewsFeed({ ...none, items: [1, 2, 3, 4, 5, 6, 7].map((n) => item(n)) });
    expect(feed).toHaveLength(5);
  });

  it("link que não passa na regra é descartado, o resto da novidade fica", () => {
    const feed = buildNewsFeed({ ...none, items: [item(1, "http://exemplo.org"), item(2, "https://exemplo.org/ok")] });
    expect(feed[0]).toMatchObject({ kind: "news", link: null, title: "T1" });
    expect(feed[1]).toMatchObject({ kind: "news", link: "https://exemplo.org/ok" });
  });
});

describe("safeNewsLink", () => {
  it("aceita só https com domínio válido", () => {
    expect(safeNewsLink("https://exemplo.org")).toBe("https://exemplo.org");
    expect(safeNewsLink("https://sub.exemplo.org/a/b?x=1")).toBe("https://sub.exemplo.org/a/b?x=1");
  });
  it.each([
    "http://exemplo.org",
    "javascript:alert(1)",
    "//exemplo.org",
    "https://localhost/x",
    "https://127.0.0.1/x",
    "https://exemplo.org/a b",
    "https://user@exemplo.org",
    "",
    null,
  ])("recusa %s", (value) => {
    expect(safeNewsLink(value)).toBeNull();
  });
});

describe("aviso de mensagens não lidas (ADR 0023)", () => {
  const base = { national: [], teamSwap: null, windowOpen: false, items: [] };
  it("entra com o número e some quando zera", () => {
    expect(buildNewsFeed({ ...base, unreadMessages: 3 })).toEqual([{ kind: "messages", count: 3 }]);
    expect(buildNewsFeed({ ...base, unreadMessages: 0 })).toEqual([]);
    expect(buildNewsFeed(base)).toEqual([]);
  });
});
