import { describe, expect, it } from "vitest";
import { parentPath, trailOf, trailPages } from "./parent-path";

describe("parentPath", () => {
  it("a página inicial não tem página-mãe", () => {
    expect(parentPath("/inicio")).toBeNull();
  });

  it("páginas de primeiro nível voltam ao início", () => {
    expect(parentPath("/casa")).toBe("/inicio");
    expect(parentPath("/perfil")).toBe("/inicio");
    expect(parentPath("/coordenacao")).toBe("/inicio");
  });

  it("o contato do perfil volta ao perfil", () => {
    expect(parentPath("/perfil/contato")).toBe("/perfil");
  });

  it("a cadeia da coordenação sobe um nível por vez, sem parar em página que não existe", () => {
    expect(parentPath("/coordenacao/casas/resultados/casa-b")).toBe("/coordenacao/casas/resultados");
    expect(parentPath("/coordenacao/casas/resultados")).toBe("/coordenacao");
    expect(parentPath("/coordenacao/casas/analise/casa-b")).toBe("/coordenacao/casas/analise");
    expect(parentPath("/coordenacao/casas/analise")).toBe("/coordenacao");
    expect(parentPath("/coordenacao/casas/delegacoes")).toBe("/coordenacao");
    expect(parentPath("/coordenacao/autorizados")).toBe("/coordenacao");
    expect(parentPath("/coordenacao/bloqueio")).toBe("/coordenacao");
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
    expect(trailOf("/perfil/contato")).toEqual(["/perfil"]);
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
    for (const path of ["/coordenacao/casas/analise/casa-b", "/coordenacao/equipes/e-1", "/perfil/contato", "/tarefas/equipes/e-1"]) {
      for (const page of trailOf(path)) expect(trailPages).toContain(page);
    }
  });
});
