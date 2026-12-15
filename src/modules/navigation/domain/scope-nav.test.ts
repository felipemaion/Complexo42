// Submenu das coordenações (#660): um item por tela de escopo, o atual pela rota, e nas telas de comando nenhum.
import { describe, expect, it } from "vitest";
import type { CoordinationScope, CoordinationScopeKind } from "./coordination-scopes";
import { scopeNav } from "./scope-nav";

function scope(kind: CoordinationScopeKind, href: string, title = href): CoordinationScope {
  return { kind, unitId: "u-a", houseKey: null, title, href, hasQuestionnaireDelegation: false };
}

const national = scope("national", "/coordenacao/nacional", "Coordenação nacional");
const house = scope("house", "/coordenacao/casa/casa-a/u-1", "Casa A");
const houseOther = scope("house", "/coordenacao/casa/casa-a/u-10", "Casa A em outra");

describe("scopeNav", () => {
  it("some com uma coordenação só, sem nenhuma ou com falha na leitura", () => {
    expect(scopeNav([national], "/coordenacao/nacional")).toBeNull();
    expect(scopeNav([], "/coordenacao/pessoas")).toBeNull();
    expect(scopeNav(null, "/coordenacao/pessoas")).toBeNull();
  });

  it("some fora da Coordenação e na entrada, onde o seletor já é a mesma lista", () => {
    expect(scopeNav([national, house], "/inicio")).toBeNull();
    expect(scopeNav([national, house], "/coordenacaox")).toBeNull();
    expect(scopeNav([national, house], "/coordenacao")).toBeNull();
    expect(scopeNav([national, house], "/coordenacao/")).toBeNull();
  });

  it("lista as telas na ordem dos escopos, com título e endereço", () => {
    const nav = scopeNav([national, house], "/coordenacao/nacional");
    expect(nav?.items.map(({ href, title }) => ({ href, title }))).toEqual([
      { href: "/coordenacao/nacional", title: "Coordenação nacional" },
      { href: "/coordenacao/casa/casa-a/u-1", title: "Casa A" },
    ]);
  });

  it("na tela do escopo, ela é a atual (page); nas páginas abaixo dela também (true)", () => {
    const onScreen = scopeNav([national, house], "/coordenacao/casa/casa-a/u-1/");
    expect(onScreen?.items.map((item) => item.current)).toEqual([null, "page"]);
    expect(onScreen?.showingAll).toBe(false);
    const below = scopeNav([national, house], "/coordenacao/casa/casa-a/u-1/membros?x=1#y");
    expect(below?.items.map((item) => item.current)).toEqual([null, "true"]);
    expect(below?.showingAll).toBe(false);
  });

  it("um endereço que só começa igual não marca outra tela", () => {
    const nav = scopeNav([house, houseOther], "/coordenacao/casa/casa-a/u-10");
    expect(nav?.items.map((item) => item.current)).toEqual([null, "page"]);
  });

  it("nas telas de comando nenhuma fica ativa e a tela mostra todas as coordenações", () => {
    const nav = scopeNav([national, house], "/coordenacao/pessoas");
    expect(nav?.items.every((item) => item.current === null)).toBe(true);
    expect(nav?.showingAll).toBe(true);
  });

  it("só as telas de escopo entram (o mesmo critério do seletor)", () => {
    expect(scopeNav([national, house], "/coordenacao/pessoas")?.items).toHaveLength(2);
  });
});
