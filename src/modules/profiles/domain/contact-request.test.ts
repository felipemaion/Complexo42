// Pedido de contato (#534): regras puras da tela. A decisão de acesso é do banco; aqui só a leitura do que o banco e o
// formulário mandam e o que a tela mostra.
import { describe, expect, it } from "vitest";
import {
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
    expect(parseContactRequestState([{ request_id: ID, state: "granted", kinds: ["whatsapp"], can_request: false }])).toEqual({
      state: "granted",
      kinds: ["whatsapp"],
      canRequest: false,
    });
  });

  it.each([null, [], [{ state: "refused", kinds: [], can_request: true }], [{ state: "pending", kinds: ["telefone"], can_request: false }]])(
    "resposta fora do formato (%j) vira null: a tela esconde o cartão",
    (raw) => {
      expect(parseContactRequestState(raw)).toBeNull();
    },
  );
});

describe("requestCardView", () => {
  it("não é colega e nunca pediu: sem cartão", () => {
    expect(requestCardView({ state: "none", kinds: [], canRequest: false })).toBeNull();
  });
  it("pode pedir: botão de pedir", () => {
    expect(requestCardView({ state: "none", kinds: [], canRequest: true })).toEqual({ status: "none", button: "request" });
  });
  it("pendente: sem botão (recusado aparece igual, pelo banco)", () => {
    expect(requestCardView({ state: "pending", kinds: [], canRequest: false })).toEqual({ status: "pending", button: null });
  });
  it("liberado: os tipos, sem botão", () => {
    expect(requestCardView({ state: "granted", kinds: ["email"], canRequest: false })).toEqual({ status: "granted", button: null, kinds: ["email"] });
  });
  it("não liberado: pedir de novo só quando o banco deixa", () => {
    expect(requestCardView({ state: "not_granted", kinds: [], canRequest: true })).toEqual({ status: "not_granted", button: "again" });
    expect(requestCardView({ state: "not_granted", kinds: [], canRequest: false })).toEqual({ status: "not_granted", button: null });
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
