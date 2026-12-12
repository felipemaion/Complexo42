import { describe, expect, it } from "vitest";
import { parseProblemReport, problemReportMaxLength, sanitizeRoute } from "./problem-report";

describe("sanitizeRoute", () => {
  it("guarda só o caminho: sem query string nem fragmento", () => {
    expect(sanitizeRoute("/conta/dados?token=abc#topo")).toBe("/conta/dados");
  });

  it("troca identificadores e tokens do caminho por [id]", () => {
    expect(sanitizeRoute("/pessoas/00000000-0000-0000-0000-0000000000aa/x")).toBe("/pessoas/[id]/x");
    expect(sanitizeRoute("/medalha/Zm9vYmFyMTIzNDU2Nzg5MGFiY2RlZg")).toBe("/medalha/[id]");
    expect(sanitizeRoute("/x/fulano@exemplo.org")).toBe("/x/[id]");
  });

  it("mantém nomes longos de tela", () => {
    expect(sanitizeRoute("/coordenacao/casas/resultados")).toBe("/coordenacao/casas/resultados");
  });

  it("recusa o que não é caminho do app", () => {
    for (const raw of [null, 7, "", "https://outro.example/x", "//outro.example", `/${"a/".repeat(150)}`]) {
      expect(sanitizeRoute(raw)).toBeNull();
    }
  });
});

describe("parseProblemReport", () => {
  const form = (route: string, message: string) => {
    const data = new FormData();
    data.set("rota", route);
    data.set("mensagem", message);
    return data;
  };

  it("apara a mensagem e limpa a rota", () => {
    expect(parseProblemReport(form("/inicio?x=1", "  o botão não responde  "))).toEqual({
      ok: true,
      report: { route: "/inicio", message: "o botão não responde" },
    });
  });

  it("recusa mensagem vazia, longa demais ou rota inválida", () => {
    expect(parseProblemReport(form("/inicio", "   "))).toEqual({ ok: false, error: "invalid" });
    expect(parseProblemReport(form("/inicio", "a".repeat(problemReportMaxLength + 1)))).toEqual({ ok: false, error: "invalid" });
    expect(parseProblemReport(form("inicio", "oi"))).toEqual({ ok: false, error: "invalid" });
  });
});
