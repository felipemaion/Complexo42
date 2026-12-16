import { describe, expect, it } from "vitest";
import type { CoordinationScope } from "./coordination-scopes";
import { scopedHref, scopeFromParam, scopeHrefFromParam, scopeParam } from "./scope-param";

const scope = (kind: CoordinationScope["kind"], href: string): CoordinationScope => ({ kind, href, unitId: href, houseKey: null, title: href, hasQuestionnaireDelegation: false });
const sp = scope("state", "/coordenacao/estadual/sp");
const region = scope("region", "/coordenacao/regional/abc");

describe("recorte por escopo no endereço (#661)", () => {
  it("o valor é o endereço da tela do escopo sem o começo", () => {
    expect(scopeParam(sp.href)).toBe("estadual/sp");
  });

  it("só as telas que já recortam levam o escopo", () => {
    expect(scopedHref("/coordenacao/equipes", "estadual/sp")).toBe("/coordenacao/equipes?escopo=estadual/sp");
    expect(scopedHref("/coordenacao/novidades", "estadual/sp", { ok: "publicada" })).toBe("/coordenacao/novidades?ok=publicada&escopo=estadual/sp");
    expect(scopedHref("/coordenacao/mapa", "estadual/sp")).toBe("/coordenacao/mapa");
    expect(scopedHref("/coordenacao/equipes", null)).toBe("/coordenacao/equipes");
    // Valor que não é tela de escopo (ou tenta levar outra coisa junto) fica de fora.
    for (const bad of ["../inicio", "estadual/sp&ok=x", "estadual/sp#x", "outra"]) expect(scopedHref("/coordenacao/equipes", bad), bad).toBe("/coordenacao/equipes");
  });

  it("só vale escopo da própria pessoa; o resto é como se não viesse", () => {
    expect(scopeFromParam([sp, region], "estadual/sp")).toBe(sp);
    for (const value of ["estadual/rj", "", undefined, ["estadual/sp"], "nacional"]) expect(scopeFromParam([sp, region], value)).toBeNull();
    expect(scopeFromParam(null, "estadual/sp")).toBeNull();
  });

  it("o endereço da tela do escopo, para a trilha, só com formato de tela", () => {
    expect(scopeHrefFromParam("estadual/sp")).toBe(sp.href);
    expect(scopeHrefFromParam("equipes")).toBeNull();
    expect(scopeHrefFromParam(null)).toBeNull();
  });
});
