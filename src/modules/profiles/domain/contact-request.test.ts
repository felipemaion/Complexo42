// Pedido de contato (#534): regras puras da tela. A decisão de acesso é do banco; aqui só a leitura do que o banco e o
// formulário mandam e o que a tela mostra.
import { describe, expect, it } from "vitest";
import {
  formatRetryDate,
  contactRequestWindowMs,
  describeKinds,
  isLiveReceivedRequest,
  parseContactRequestDecision,
  parseContactRequestOutcome,
  parseContactRequestState,
  parseReceivedRequests,
  requestCardView,
} from "./contact-request";

const ID = "5a4b3c2d-1e0f-4a9b-8c7d-6e5f4a3b2c1d";
const kindsText = { whatsapp: "WhatsApp", social: "redes sociais", email: "e-mail" };

describe("parseContactRequestState", () => {
  it("lê a linha da função do banco", () => {
    expect(parseContactRequestState([{ request_id: ID, state: "granted", kinds: ["whatsapp"], can_request: false, retry_at: null }])).toEqual({
      state: "granted",
      kinds: ["whatsapp"],
      canRequest: false,
      retryAt: null,
    });
  });

  it("lê a data de pedir de novo", () => {
    const retry = "2026-12-18T22:59:09.179409+00:00";
    expect(parseContactRequestState([{ request_id: ID, state: "not_granted", kinds: [], can_request: false, retry_at: retry }])?.retryAt).toBe(retry);
  });

  it.each([null, [], [{ state: "refused", kinds: [], can_request: true }], [{ state: "pending", kinds: ["telefone"], can_request: false, retry_at: null }], [{ state: "pending", kinds: [], can_request: false }]])(
    "resposta fora do formato (%j) vira null: a tela esconde o cartão",
    (raw) => {
      expect(parseContactRequestState(raw)).toBeNull();
    },
  );
});

describe("requestCardView", () => {
  it("não é colega e nunca pediu: sem cartão", () => {
    expect(requestCardView({ state: "none", kinds: [], canRequest: false, retryAt: null })).toBeNull();
  });
  it("pode pedir: botão de pedir", () => {
    expect(requestCardView({ state: "none", kinds: [], canRequest: true, retryAt: null })).toEqual({ status: "none", button: "request" });
  });
  it("pendente: sem botão (recusado aparece igual, pelo banco)", () => {
    expect(requestCardView({ state: "pending", kinds: [], canRequest: false, retryAt: null })).toEqual({ status: "pending", button: null });
  });
  it("liberado: os tipos, sem botão", () => {
    expect(requestCardView({ state: "granted", kinds: ["email"], canRequest: false, retryAt: null })).toEqual({ status: "granted", button: null, kinds: ["email"] });
  });
  it("não liberado: pedir de novo só quando o banco deixa", () => {
    expect(requestCardView({ state: "not_granted", kinds: [], canRequest: true, retryAt: null })).toEqual({ status: "not_granted", button: "again", retryAt: null });
    expect(requestCardView({ state: "not_granted", kinds: [], canRequest: false, retryAt: null })).toEqual({ status: "not_granted", button: null, retryAt: null });
  });
  it("não liberado ainda no prazo do próprio pedido: sem botão, com a data de pedir de novo", () => {
    const retryAt = "2026-12-18T22:59:09Z";
    expect(requestCardView({ state: "not_granted", kinds: [], canRequest: false, retryAt })).toEqual({ status: "not_granted", button: null, retryAt });
  });
});

describe("formatRetryDate", () => {
  it("meia-noite em Brasília: o próprio dia (já vale o dia inteiro)", () => {
    expect(formatRetryDate("2026-12-18T03:00:00Z")).toBe("18 de dezembro de 2026");
    expect(formatRetryDate("2026-12-18T00:00:00-03:00")).toBe("18 de dezembro de 2026");
  });

  it("qualquer outra hora: o dia seguinte, para 'a partir de' valer o dia inteiro", () => {
    expect(formatRetryDate("2026-12-18T22:59:09.179409+00:00")).toBe("19 de dezembro de 2026"); // 19h59 em Brasília
    expect(formatRetryDate("2026-12-18T03:00:01Z")).toBe("19 de dezembro de 2026"); // 00:00:01
    expect(formatRetryDate("2026-12-18T03:00:00.001Z")).toBe("19 de dezembro de 2026"); // 00:00:00,001
    expect(formatRetryDate("2026-12-19T02:59:59Z")).toBe("19 de dezembro de 2026"); // 23h59 do dia 18
  });

  it("o fuso é o de Brasília, não o UTC: 01h UTC ainda é o dia anterior", () => {
    expect(formatRetryDate("2026-12-19T01:00:00Z")).toBe("19 de dezembro de 2026"); // 22h do dia 18
  });

  it("vira o mês e o ano", () => {
    expect(formatRetryDate("2026-12-31T15:00:00Z")).toBe("1 de janeiro de 2027");
    expect(formatRetryDate("2027-02-28T12:00:00Z")).toBe("1 de março de 2027");
  });
});

describe("describeKinds", () => {
  it("junta os tipos na ordem fixa, com 'e' no último", () => {
    expect(describeKinds(["email", "whatsapp"], kindsText, "e")).toBe("WhatsApp e e-mail");
    expect(describeKinds(["social", "email", "whatsapp"], kindsText, "e")).toBe("WhatsApp, redes sociais e e-mail");
    expect(describeKinds(["social"], kindsText, "e")).toBe("redes sociais");
  });
});

describe("parseContactRequestDecision", () => {
  const form = (entries: [string, string][]) => {
    const data = new FormData();
    for (const [key, value] of entries) data.append(key, value);
    return data;
  };
  it("liberar com os tipos marcados (sem repetição)", () => {
    expect(parseContactRequestDecision(form([["pedido", ID], ["decisao", "liberar"], ["tipo", "email"], ["tipo", "whatsapp"], ["tipo", "email"]]))).toEqual({
      id: ID,
      grant: true,
      kinds: ["whatsapp", "email"],
    });
  });
  it("recusar ignora os tipos", () => {
    expect(parseContactRequestDecision(form([["pedido", ID], ["decisao", "recusar"], ["tipo", "email"]]))).toEqual({ id: ID, grant: false, kinds: [] });
  });
  it.each<[string, [string, string][]]>([
    ["sem id", [["decisao", "liberar"], ["tipo", "email"]]],
    ["id inválido", [["pedido", "x"], ["decisao", "liberar"], ["tipo", "email"]]],
    ["decisão inválida", [["pedido", ID], ["decisao", "talvez"]]],
    ["tipo inválido", [["pedido", ID], ["decisao", "liberar"], ["tipo", "telefone"]]],
  ])("%s: null", (_label, entries) => {
    expect(parseContactRequestDecision(form(entries))).toBeNull();
  });
  it("liberar sem tipo é válido aqui (o aviso de 'marque um' vem do resultado)", () => {
    expect(parseContactRequestDecision(form([["pedido", ID], ["decisao", "liberar"]]))).toEqual({ id: ID, grant: true, kinds: [] });
  });
});

describe("pedidos recebidos", () => {
  const now = new Date("2026-12-11T12:00:00Z");
  const recent = new Date(now.getTime() - contactRequestWindowMs + 60_000).toISOString();
  const old = new Date(now.getTime() - contactRequestWindowMs - 60_000).toISOString();

  it("lê as linhas e guarda só os pendentes no prazo e os liberados, do mais novo", () => {
    const rows = parseReceivedRequests([
      { id: ID, requester_id: ID, status: "pending", kinds: [], created_at: old },
      { id: "6a4b3c2d-1e0f-4a9b-8c7d-6e5f4a3b2c1d", requester_id: ID, status: "granted", kinds: ["social"], created_at: old },
      { id: "7a4b3c2d-1e0f-4a9b-8c7d-6e5f4a3b2c1d", requester_id: ID, status: "pending", kinds: [], created_at: recent },
    ]).filter((r) => isLiveReceivedRequest(r, now));
    expect(rows.map((r) => [r.status, r.kinds])).toEqual([
      ["pending", []],
      ["granted", ["social"]],
    ]);
  });

  it("formato inesperado: lista vazia", () => {
    expect(parseReceivedRequests([{ id: 1 }])).toEqual([]);
    expect(parseReceivedRequests(null)).toEqual([]);
  });
});

describe("parseContactRequestOutcome", () => {
  it("aceita só os resultados conhecidos", () => {
    expect(parseContactRequestOutcome("liberado")).toBe("liberado");
    expect(parseContactRequestOutcome("sem-tipo")).toBe("sem-tipo");
    expect(parseContactRequestOutcome("<script>")).toBeNull();
    expect(parseContactRequestOutcome(undefined)).toBeNull();
  });
});
