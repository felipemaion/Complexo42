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

const MANAGER = ["waitlist", "memberBlock", "roles", "news", "peopleSearch", "memberMap", "teams", "badges"];

describe("coordinationEntry", () => {
  it("sem escopo, ou com a leitura falhando, não há tela", () => {
    expect(coordinationEntry([])).toEqual({ kind: "none" });
    expect(coordinationEntry(null)).toEqual({ kind: "none" });
  });

  it("monitor e coordenador de casa ainda não têm tela (PRs 6 e 7b)", () => {
    expect(coordinationEntry([monitoring, house])).toEqual({ kind: "none" });
  });

  it("um escopo com tela: direto para ela, sem seletor", () => {
    expect(coordinationEntry([sp])).toEqual({ kind: "direct", href: sp.href });
    // Um papel sem tela não conta: segue direto.
    expect(coordinationEntry([region, monitoring])).toEqual({ kind: "direct", href: region.href });
  });

  it("dois ou mais escopos com tela: o seletor, na ordem recebida", () => {
    expect(coordinationEntry([sp, region, house])).toEqual({ kind: "picker", scopes: [sp, region] });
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

  it("escopo sem tela não abre pelo endereço", () => {
    expect(screenAt([monitoring], monitoring.href)).toBeNull();
  });
});

describe("screenCommands", () => {
  it("regional: só os comandos de todo gestor", () => {
    expect(screenCommands(region, { questionnaireNational: false })).toEqual(MANAGER);
  });

  it("estadual: os de todo gestor e as regiões do estado", () => {
    expect(screenCommands(sp, { questionnaireNational: false })).toEqual(["waitlist", "memberBlock", "roles", "regions", ...MANAGER.slice(3)]);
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
    expect(screenCommands(national, { questionnaireNational: true })).toEqual([...coordinationCommands]);
    const withoutQuestionnaire = screenCommands(national, { questionnaireNational: false });
    for (const command of ["results", "queue", "delegations", "window"]) expect(withoutQuestionnaire).not.toContain(command);
    expect(withoutQuestionnaire).toEqual(expect.arrayContaining(["states", "regions", "allowlist", "academy", "skillsQueue", "skillsCatalog"]));
  });
});

describe("isScopeScreenPath", () => {
  it("as telas de escopo, com ou sem barra e busca", () => {
    for (const path of ["/coordenacao/nacional", "/coordenacao/estadual/sp", "/coordenacao/regional/u-region/", "/coordenacao/nacional?x=1"]) {
      expect(isScopeScreenPath(path), path).toBe(true);
    }
  });

  it("a entrada, as páginas de comando e o que fica abaixo de uma tela não são tela de escopo", () => {
    for (const path of ["/coordenacao", "/coordenacao/espera", "/coordenacao/estados", "/coordenacao/estadual", "/coordenacao/regional/u/mais", "/coordenacao/nacionalx"]) {
      expect(isScopeScreenPath(path), path).toBe(false);
    }
  });
});
