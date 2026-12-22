import { describe, expect, it } from "vitest";
import { pageTrail, parentPath, trailOf, trailPages } from "./parent-path";

describe("parentPath", () => {
  it("a página inicial não tem página-mãe", () => {
    expect(parentPath("/inicio")).toBeNull();
  });

  it("páginas de primeiro nível voltam ao início", () => {
    expect(parentPath("/casa")).toBe("/inicio");
    expect(parentPath("/conta")).toBe("/inicio");
    expect(parentPath("/coordenacao")).toBe("/inicio");
    expect(parentPath("/medalhas")).toBe("/inicio");
    expect(parentPath("/pontos")).toBe("/inicio");
    expect(parentPath("/participacao")).toBe("/inicio");
  });

  it("as páginas da conta voltam à conta", () => {
    for (const path of ["/conta/dados", "/conta/contato", "/conta/visibilidade", "/conta/habilidades", "/conta/senha", "/conta/termo"]) {
      expect(parentPath(path)).toBe("/conta");
    }
  });

  it("a cadeia da coordenação sobe um nível por vez, sem parar em página que não existe", () => {
    expect(parentPath("/coordenacao/casas/resultados/casa-b")).toBe("/coordenacao/casas/resultados");
    expect(parentPath("/coordenacao/casas/resultados")).toBe("/coordenacao");
    expect(parentPath("/coordenacao/casas/analise/casa-b")).toBe("/coordenacao/casas/analise");
    expect(parentPath("/coordenacao/casas/analise")).toBe("/coordenacao");
    expect(parentPath("/coordenacao/casas/delegacoes")).toBe("/coordenacao");
    expect(parentPath("/coordenacao/autorizados")).toBe("/coordenacao");
    expect(parentPath("/coordenacao/bloqueio")).toBe("/coordenacao");
    expect(parentPath("/coordenacao/denuncias")).toBe("/coordenacao");
    expect(parentPath("/coordenacao/denuncias/11111111-2222-4333-8444-555555555555")).toBe("/coordenacao/denuncias");
    expect(parentPath("/coordenacao/espera")).toBe("/coordenacao");
  });

  it("ignora barra final e parâmetros de busca", () => {
    expect(parentPath("/casa/")).toBe("/inicio");
    expect(parentPath("/coordenacao/casas/resultados/casa-b/?aba=1")).toBe("/coordenacao/casas/resultados");
  });

  it("caminho desconhecido dentro de uma seção sobe até a página conhecida mais próxima", () => {
    expect(parentPath("/coordenacao/futura/tela")).toBe("/coordenacao");
  });

  it("caminho fora do app logado volta ao início", () => {
    expect(parentPath("/qualquer-coisa")).toBe("/inicio");
    expect(parentPath("/")).toBe("/inicio");
  });
});

describe("trailOf", () => {
  it("página de primeiro nível não tem trilha: a aba já diz onde a pessoa está", () => {
    expect(trailOf("/inicio")).toEqual([]);
    expect(trailOf("/coordenacao")).toEqual([]);
    expect(trailOf("/casa")).toEqual([]);
  });

  it("a trilha vai da área até a página-mãe, sem o início", () => {
    expect(trailOf("/conta/contato")).toEqual(["/conta"]);
    expect(trailOf("/coordenacao/casas/resultados/casa-b")).toEqual(["/coordenacao", "/coordenacao/casas/resultados"]);
  });

  it("as listas com página de detalhe entram na trilha do detalhe", () => {
    expect(trailOf("/coordenacao/equipes/e-1")).toEqual(["/coordenacao", "/coordenacao/equipes"]);
    expect(trailOf("/coordenacao/medalhas/m-1")).toEqual(["/coordenacao", "/coordenacao/medalhas"]);
    expect(trailOf("/coordenacao/pessoas/p-1/historico")).toEqual(["/coordenacao", "/coordenacao/pessoas"]);
    expect(trailOf("/coordenacao/habilidades/catalogo")).toEqual(["/coordenacao", "/coordenacao/habilidades"]);
    expect(trailOf("/tarefas/equipes/e-1/linha-do-tempo")).toEqual(["/tarefas"]);
  });

  it("toda página da trilha está em trailPages, que o cabeçalho usa para dar nome a cada uma", () => {
    for (const path of ["/coordenacao/casas/analise/casa-b", "/coordenacao/equipes/e-1", "/conta/contato", "/tarefas/equipes/e-1"]) {
      for (const page of trailOf(path)) expect(trailPages).toContain(page);
    }
  });
});

describe("pageTrail", () => {
  it("a página atual fecha a trilha, depois das mães", () => {
    expect(pageTrail("/conta/contato")).toEqual({ parents: ["/conta"], current: "/conta/contato" });
    expect(pageTrail("/coordenacao/casas/resultados/?aba=1")).toEqual({ parents: ["/coordenacao"], current: "/coordenacao/casas/resultados" });
  });

  it("numa rota com id, só as mães: o nome do detalhe não está na tabela", () => {
    expect(pageTrail("/coordenacao/equipes/e-1")).toEqual({ parents: ["/coordenacao", "/coordenacao/equipes"], current: null });
    expect(pageTrail("/tarefas/equipes/e-1")).toEqual({ parents: ["/tarefas"], current: null });
  });

  it("página de primeiro nível fica sem mães, e o cabeçalho não mostra trilha", () => {
    expect(pageTrail("/medalhas").parents).toEqual([]);
    expect(pageTrail("/casa").parents).toEqual([]);
  });
});

describe("tabela de páginas-mãe", () => {
  // Uma mãe fora da tabela sumiria da trilha sem aviso (sem nome em trailLabels) e cortaria a cadeia.
  it("toda mãe é o início ou uma página da tabela", () => {
    for (const page of trailPages) expect(["/inicio", ...trailPages]).toContain(parentPath(page));
  });
});
