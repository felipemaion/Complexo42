// Telas da coordenação por escopo (#540, PR 5): o seletor só com duas ou mais telas, a tela certa para o
// endereço (fora do escopo, nada) e os comandos de cada escopo.
import { describe, expect, it } from "vitest";
import type { CoordinationScope, CoordinationScopeKind } from "./coordination-scopes";
import { coordinationCommands, coordinationEntry, isScopeScreenPath, screenAt, screenCommands } from "./coordination-screens";

function scope(kind: CoordinationScopeKind, href: string, hasQuestionnaireDelegation = false): CoordinationScope {
  return { kind, unitId: `u-${kind}`, houseKey: null, title: kind, href, hasQuestionnaireDelegation };
}

const national = scope("national", "/coordenacao/nacional");
const sp = scope("state", "/coordenacao/estadual/sp");
const region = scope("region", "/coordenacao/regional/u-region");
const monitoring = scope("monitoring", "/coordenacao/monitoria/u-region");
const house = scope("house", "/coordenacao/casa/casa-b/u-root");

const MANAGER = ["waitlist", "memberBlock", "messageReports", "roles", "news", "peopleSearch", "memberMap", "teams", "missions", "badges"];

describe("coordinationEntry", () => {
  it("sem escopo, ou com a leitura falhando, não há tela", () => {
    expect(coordinationEntry([])).toEqual({ kind: "none" });
    expect(coordinationEntry(null)).toEqual({ kind: "none" });
  });

  it("coordenador de casa tem tela (PR 7b), como o monitor (PR 6)", () => {
    expect(coordinationEntry([house])).toEqual({ kind: "direct", href: house.href });
    // Coordenador de casa da região, que também é monitor dela (#582): as duas telas no seletor.
    expect(coordinationEntry([monitoring, house])).toEqual({ kind: "picker", scopes: [monitoring, house] });
  });

  it("um escopo com tela: direto para ela, sem seletor", () => {
    expect(coordinationEntry([sp])).toEqual({ kind: "direct", href: sp.href });
  });

  it("dois ou mais escopos com tela: o seletor, na ordem recebida", () => {
    expect(coordinationEntry([sp, region, house])).toEqual({ kind: "picker", scopes: [sp, region, house] });
    // Gestor estadual que também é monitor: as duas telas no seletor.
    expect(coordinationEntry([sp, monitoring])).toEqual({ kind: "picker", scopes: [sp, monitoring] });
  });
});

describe("screenAt", () => {
  it("acha a tela do endereço entre os escopos da pessoa", () => {
    expect(screenAt([national, sp], "/coordenacao/estadual/sp")).toBe(sp);
    expect(screenAt([national], "/coordenacao/nacional")).toBe(national);
  });

  it("fora do escopo, nada: outra UF, outra região, a nacional para quem é do estado, sigla em maiúsculas", () => {
    expect(screenAt([sp], "/coordenacao/estadual/rj")).toBeNull();
    expect(screenAt([region], "/coordenacao/regional/outra")).toBeNull();
    expect(screenAt([sp, region], "/coordenacao/nacional")).toBeNull();
    expect(screenAt([sp], "/coordenacao/estadual/SP")).toBeNull();
    expect(screenAt(null, "/coordenacao/nacional")).toBeNull();
  });

  it("a casa e a monitoria abrem pelo endereço; outra casa ou outro território, não", () => {
    expect(screenAt([house], house.href)).toBe(house);
    expect(screenAt([house], "/coordenacao/casa/outra/u-root")).toBeNull();
    expect(screenAt([house], "/coordenacao/casa/casa-b/outra")).toBeNull();
    expect(screenAt([monitoring], monitoring.href)).toBe(monitoring);
    expect(screenAt([monitoring], "/coordenacao/monitoria/outra")).toBeNull();
  });
});

describe("screenCommands", () => {
  it("casa: a busca por habilidade e coorte e os membros, mesmo com delegação ou com a permissão nacional", () => {
    expect(screenCommands(house, { questionnaireNational: false })).toEqual(["news", "peopleSearch", "houseMembers", "activities"]);
    expect(screenCommands({ ...house, hasQuestionnaireDelegation: true }, { questionnaireNational: true })).toEqual(["news", "peopleSearch", "houseMembers", "activities"]);
  });

  it("monitoria: só equipes, medalhas e o mapa, mesmo com delegação ou com a permissão nacional", () => {
    expect(screenCommands(monitoring, { questionnaireNational: false })).toEqual(["memberMap", "teams", "missions", "badges"]);
    expect(screenCommands({ ...monitoring, hasQuestionnaireDelegation: true }, { questionnaireNational: true })).toEqual(["memberMap", "teams", "missions", "badges"]);
  });

  it("regional: só os comandos de todo gestor", () => {
    expect(screenCommands(region, { questionnaireNational: false })).toEqual(MANAGER);
  });

  // O gestor regional não publica nem aprova atividades (ADR 0021): o link levaria a um 404.
  it("região, estado e nacional publicam atividade (#704)", () => {
    expect(screenCommands(region, { questionnaireNational: false })).toContain("activities");
    expect(screenCommands(sp, { questionnaireNational: false })).toContain("activities");
    expect(screenCommands(national, { questionnaireNational: false })).toContain("activities");
  });

  it("estadual: os de todo gestor e as regiões do estado", () => {
    expect(screenCommands(sp, { questionnaireNational: false })).toEqual(["waitlist", "memberBlock", "messageReports", "roles", "regions", ...MANAGER.slice(4), "activities"]);
  });

  it("delegação do questionário: resultados e fila na tela do papel delegado, nunca delegar nem a janela", () => {
    const delegated = screenCommands({ ...sp, hasQuestionnaireDelegation: true }, { questionnaireNational: false });
    expect(delegated).toEqual(expect.arrayContaining(["results", "queue"]));
    expect(delegated).not.toContain("delegations");
    expect(delegated).not.toContain("window");
    // A permissão nacional do questionário não vaza para a tela estadual.
    expect(screenCommands(sp, { questionnaireNational: true })).not.toContain("results");
  });

  it("nacional: tudo, e o questionário só se o banco disser que é a coordenação nacional dele", () => {
    // Tudo menos os membros da casa, que são da tela do coordenador de casa.
    expect(screenCommands(national, { questionnaireNational: true })).toEqual(coordinationCommands.filter((command) => command !== "houseMembers"));
    const withoutQuestionnaire = screenCommands(national, { questionnaireNational: false });
    for (const command of ["results", "queue", "delegations", "window"]) expect(withoutQuestionnaire).not.toContain(command);
    expect(withoutQuestionnaire).toEqual(expect.arrayContaining(["states", "regions", "allowlist", "academy", "skillsQueue", "skillsCatalog"]));
  });
});

describe("isScopeScreenPath", () => {
  it("as telas de escopo, com ou sem barra e busca", () => {
    for (const path of ["/coordenacao/nacional", "/coordenacao/estadual/sp", "/coordenacao/regional/u-region/", "/coordenacao/nacional?x=1", "/coordenacao/monitoria/u-a", "/coordenacao/casa/casa-x/u-a/"]) {
      expect(isScopeScreenPath(path), path).toBe(true);
    }
  });

  it("a entrada, as páginas de comando e o que fica abaixo de uma tela não são tela de escopo", () => {
    for (const path of ["/coordenacao", "/coordenacao/espera", "/coordenacao/estados", "/coordenacao/estadual", "/coordenacao/regional/u/mais", "/coordenacao/nacionalx", "/coordenacao/casa/casa-x", "/coordenacao/casa/casa-x/u-a/membros"]) {
      expect(isScopeScreenPath(path), path).toBe(false);
    }
  });
});
