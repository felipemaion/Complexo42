// Abas fixas do cabeçalho (#540): a aba atual sai da rota e a de Coordenação só aparece com papel.
import { describe, expect, it } from "vitest";
import type { CoordinationScope, CoordinationScopeKind } from "./coordination-scopes";
import { activeTab, hasCoordinationTab, visibleTabs } from "./tabs";

function scope(kind: CoordinationScopeKind): CoordinationScope {
  return { kind, unitId: "u-a", houseKey: null, title: "t", href: "/coordenacao", hasQuestionnaireDelegation: false };
}

describe("activeTab", () => {
  it("cada área marca a sua aba, também nas páginas de dentro dela", () => {
    expect(activeTab("/inicio")).toBe("home");
    expect(activeTab("/tarefas/equipes/e-1/missoes/m-1")).toBe("tasks");
    expect(activeTab("/casa")).toBe("house");
    expect(activeTab("/coordenacao/casas/resultados/casa-b")).toBe("coordination");
  });

  it("a conta e as páginas dela marcam a aba Conta", () => {
    expect(activeTab("/conta")).toBe("account");
    expect(activeTab("/conta/dados")).toBe("account");
    expect(activeTab("/conta/senha")).toBe("account");
  });

  it("medalhas e participação marcam o Início, que tem os atalhos para elas (revisão do #557)", () => {
    expect(activeTab("/medalhas")).toBe("home");
    expect(activeTab("/pontos")).toBe("home");
    expect(activeTab("/participacao?salvo=1")).toBe("home");
  });

  it("não confunde prefixo de texto com seção, e ignora barra final e busca", () => {
    expect(activeTab("/casas")).toBeNull();
    expect(activeTab("/tarefas/?aba=1")).toBe("tasks");
  });

  it("página fora das abas (perfil de outra pessoa) não marca nenhuma", () => {
    expect(activeTab("/pessoas/p-1")).toBeNull();
  });
});

describe("hasCoordinationTab", () => {
  it("o coordenador nacional, estadual ou regional e o monitor (#540, PR 6) veem a aba", () => {
    for (const kind of ["national", "state", "region", "monitoring"] as const) expect(hasCoordinationTab([scope(kind)])).toBe(true);
  });

  it("sem papel, a aba some; o coordenador de casa tem a aba (PR 7b)", () => {
    expect(hasCoordinationTab([])).toBe(false);
    expect(hasCoordinationTab([scope("house")])).toBe(true);
  });

  it("falha ao ler os papéis (null) esconde a aba", () => {
    expect(hasCoordinationTab(null)).toBe(false);
  });
});

describe("visibleTabs", () => {
  it("com coordenação: as cinco abas, na ordem fixa", () => {
    expect(visibleTabs({ hasCoordination: true }).map((tab) => tab.key)).toEqual(["home", "tasks", "house", "coordination", "account"]);
  });

  it("sem coordenação: a aba some e as outras ficam na mesma ordem", () => {
    expect(visibleTabs({ hasCoordination: false }).map((tab) => tab.key)).toEqual(["home", "tasks", "house", "account"]);
  });

  it("cada aba leva à página de entrada da área", () => {
    expect(Object.fromEntries(visibleTabs({ hasCoordination: true }).map((tab) => [tab.key, tab.href]))).toEqual({
      home: "/inicio",
      tasks: "/tarefas",
      house: "/casa",
      coordination: "/coordenacao",
      account: "/conta",
    });
  });
});

describe("aba Mensagens (ADR 0023)", () => {
  it("só com as mensagens ligadas, depois de Tarefas", () => {
    expect(visibleTabs({ hasCoordination: true, hasMessages: true }).map((tab) => tab.key)).toEqual(["home", "tasks", "messages", "house", "coordination", "account"]);
    expect(visibleTabs({ hasCoordination: false }).map((tab) => tab.key)).not.toContain("messages");
  });
  it("marca a aba nas telas de mensagem", () => {
    for (const path of ["/mensagens", "/mensagens/nova", "/mensagens/abc"]) expect(activeTab(path)).toBe("messages");
  });
});
