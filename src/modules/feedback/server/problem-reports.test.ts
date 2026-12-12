import { describe, expect, it, vi } from "vitest";
import { canReadProblemReports, readProblemReportQueue, sendProblemReport, setProblemReportStatus, type FeedbackClient } from "./problem-reports";

const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const deps = { log, decrypt: async () => "Pessoa Fictícia" };
const report = { route: "/inicio", message: "texto que não pode ir para o log" };
const id = "0b6f2d4e-3c1a-4f8e-9d2b-7a5c6e1f0a93";

function client(answer: { data?: unknown; error?: { code: string; details?: string } | null }): FeedbackClient {
  const result = Promise.resolve({ data: answer.data ?? null, error: answer.error ?? null });
  return {
    from: () => ({ insert: () => result, update: () => ({ eq: () => ({ select: () => result }) }) }),
    rpc: () => result,
  };
}

describe("relatos de problema no servidor", () => {
  it("envio: confirma, traduz o limite e registra só o código do erro", async () => {
    expect(await sendProblemReport(client({}), report, deps)).toEqual({ status: "done" });
    expect(await sendProblemReport(client({ error: { code: "54000", details: "10" } }), report, deps)).toEqual({ status: "rate_limited", retryInMinutes: 10 });
    expect(await sendProblemReport(client({ error: { code: "42501" } }), report, deps)).toEqual({ status: "failed" });
    expect(JSON.stringify(log.error.mock.calls)).not.toContain("texto que não pode");
  });

  it("limite sem os minutos (ou com lixo no campo): não inventa", async () => {
    for (const details of [undefined, "", "0", "61", "dez"]) {
      expect(await sendProblemReport(client({ error: { code: "54000", details } }), report, deps)).toEqual({ status: "rate_limited" });
    }
  });

  it("a triagem falha fechada", async () => {
    expect(await canReadProblemReports(client({ data: true }))).toBe(true);
    expect(await canReadProblemReports(client({ data: true, error: { code: "x" } }))).toBe(false);
    await expect(readProblemReportQueue(client({ error: { code: "42501" } }), deps)).rejects.toThrow();
  });

  it("a fila traz o autor decifrado", async () => {
    const row = { id, reporter_id: id, display_name_enc: "v1.x", route: "/inicio", message: "m", status: "new", created_at: "2026-12-12T10:00:00Z" };
    expect(await readProblemReportQueue(client({ data: [row] }), deps)).toEqual([
      { id, author: "Pessoa Fictícia", route: "/inicio", message: "m", status: "new", createdAt: "2026-12-12T10:00:00Z" },
    ]);
  });

  it("marcar sem permissão (nenhuma linha) ou com entrada inválida → não", async () => {
    expect(await setProblemReportStatus(client({ data: [{ id }] }), { id, status: "handled" }, deps)).toBe(true);
    expect(await setProblemReportStatus(client({ data: [] }), { id, status: "handled" }, deps)).toBe(false);
    expect(await setProblemReportStatus(client({ data: [{ id }] }), { id, status: "outro" }, deps)).toBe(false);
  });
});
