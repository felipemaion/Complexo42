import { describe, expect, it } from "vitest";
import {
  ANY_TEAM,
  parseMyTeamSwap,
  parseSwapDecisionForm,
  parseSwapRequestForm,
  parseTeamSwapQueue,
  swapDay, swapDayMonth,
  teamSwapErrorOf,
} from "./team-swap";

const team = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const request = "33333333-3333-4333-8333-333333333333";
const person = "44444444-4444-4444-8444-444444444444";

const form = (values: Record<string, string>) => (key: string) => values[key] ?? null;

describe("parseMyTeamSwap", () => {
  it("lê a janela, a equipe, as opções e o último pedido", () => {
    expect(
      parseMyTeamSwap({
        window_open: true,
        window_until: "2026-12-19",
        team: { id: team, name: "Equipe A1" },
        options: [{ id: other, name: "Equipe A2" }],
        request: {
          id: request,
          status: "pending",
          from_team_name: "Equipe A1",
          to_team_id: other,
          to_team_name: "Equipe A2",
          created_at: "2026-12-12T13:00:00+00:00",
          closed_at: null,
        },
      }),
    ).toEqual({
      windowOpen: true,
      windowUntil: "2026-12-19",
      team: { id: team, name: "Equipe A1" },
      options: [{ id: other, name: "Equipe A2" }],
      request: {
        id: request,
        status: "pending",
        fromTeamName: "Equipe A1",
        toTeamId: other,
        toTeamName: "Equipe A2",
        createdAt: "2026-12-12T13:00:00+00:00",
        closedAt: null,
      },
    });
  });

  it("sem equipe e sem pedido", () => {
    expect(parseMyTeamSwap({ window_open: false, window_until: null, team: null, options: [], request: null })).toEqual({
      windowOpen: false,
      windowUntil: null,
      team: null,
      options: [],
      request: null,
    });
  });

  it("nulo (não é membro ativo) e formato inesperado viram nulo", () => {
    expect(parseMyTeamSwap(null)).toBeNull();
    expect(parseMyTeamSwap({ window_open: "sim" })).toBeNull();
    expect(
      parseMyTeamSwap({ window_open: true, window_until: null, team: null, options: [], request: { id: request, status: "talvez" } }),
    ).toBeNull();
  });
});

describe("parseTeamSwapQueue", () => {
  it("lê a fila da coordenação", () => {
    expect(
      parseTeamSwapQueue([
        {
          id: request,
          profile_id: person,
          from_team_id: team,
          from_team_name: "Equipe A1",
          to_team_id: null,
          to_team_name: null,
          created_at: "2026-12-12T13:00:00+00:00",
        },
      ]),
    ).toEqual([
      { id: request, profileId: person, fromTeamId: team, fromTeamName: "Equipe A1", toTeamId: null, toTeamName: null, createdAt: "2026-12-12T13:00:00+00:00" },
    ]);
  });

  it("formato inesperado: nulo", () => {
    expect(parseTeamSwapQueue([{ id: "x" }])).toBeNull();
    expect(parseTeamSwapQueue("x")).toBeNull();
  });
});

describe("parseSwapRequestForm", () => {
  it("uma equipe ou qualquer outra", () => {
    expect(parseSwapRequestForm(team.toUpperCase())).toEqual({ ok: true, teamId: team });
    expect(parseSwapRequestForm(ANY_TEAM)).toEqual({ ok: true, teamId: null });
  });

  it("nada escolhido ou texto livre: inválido", () => {
    expect(parseSwapRequestForm(null)).toEqual({ ok: false });
    expect(parseSwapRequestForm("")).toEqual({ ok: false });
    expect(parseSwapRequestForm("Equipe A2")).toEqual({ ok: false });
  });
});

describe("parseSwapDecisionForm", () => {
  it("aprovar e recusar só com o pedido", () => {
    expect(parseSwapDecisionForm(form({ pedido: request, acao: "aprovar" }))).toEqual({ requestId: request, action: "approve", teamId: null });
    expect(parseSwapDecisionForm(form({ pedido: request, acao: "recusar", destino: team }))).toEqual({ requestId: request, action: "refuse", teamId: null });
  });

  it("mover exige a equipe de destino", () => {
    expect(parseSwapDecisionForm(form({ pedido: request, acao: "mover", destino: other }))).toEqual({ requestId: request, action: "move", teamId: other });
    expect(parseSwapDecisionForm(form({ pedido: request, acao: "mover" }))).toBeNull();
    expect(parseSwapDecisionForm(form({ pedido: request, acao: "mover", destino: "" }))).toBeNull();
  });

  it("pedido ou decisão inválidos: nulo", () => {
    expect(parseSwapDecisionForm(form({ pedido: "x", acao: "aprovar" }))).toBeNull();
    expect(parseSwapDecisionForm(form({ pedido: request, acao: "approve" }))).toBeNull();
    expect(parseSwapDecisionForm(form({ pedido: request, acao: "constructor" }))).toBeNull();
  });
});

describe("teamSwapErrorOf", () => {
  it("cada código do banco vira um motivo da tela", () => {
    expect(teamSwapErrorOf({ code: "C7605" }, "exists")).toBe("window_closed");
    expect(teamSwapErrorOf({ code: "PT422" }, "exists")).toBe("unavailable");
    expect(teamSwapErrorOf({ code: "PT409" }, "exists")).toBe("exists");
    expect(teamSwapErrorOf({ code: "PT409" }, "closed")).toBe("closed");
    expect(teamSwapErrorOf({ code: "22023" }, "closed")).toBe("invalid");
  });

  it("o resto é falha, sem confiar em chave herdada", () => {
    expect(teamSwapErrorOf({ code: "XX000" }, "exists")).toBe("failed");
    expect(teamSwapErrorOf({ code: "constructor" }, "exists")).toBe("failed");
    expect(teamSwapErrorOf(null, "exists")).toBe("failed");
  });
});

describe("swapDay", () => {
  it("a data no fuso de Brasília", () => {
    expect(swapDay("2026-12-13T02:00:00+00:00")).toBe("12/12/2026");
    expect(swapDay("2026-12-19")).toBe("19/12/2026");
    expect(swapDay("x")).toBe("");
  });

  it("swapDayMonth dá DD/MM de uma data simples e vazio para o resto", () => {
    expect(swapDayMonth("2026-12-19")).toBe("19/12");
    expect(swapDayMonth("2026-12-19T10:00:00Z")).toBe("");
    expect(swapDayMonth("")).toBe("");
  });
});
