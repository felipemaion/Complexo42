import { describe, expect, it, vi } from "vitest";
import { parseQueueQuery, queueHref } from "../domain/problem-report";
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

const everything = { filters: { status: null, days: null }, cursor: null };
const at = "2026-12-12T10:00:00.123456+00:00";

// #627: o endereço da fila carrega só o filtro e a posição (data e id do relato), nunca dado pessoal.
describe("filtro e posição da fila no endereço", () => {
  it("lê o que vale e ignora o resto", () => {
    expect(parseQueueQuery({})).toEqual(everything);
    expect(parseQueueQuery({ estado: "tratado", periodo: "30", apos: at, apos_id: id, apos_estado: "tratado" })).toEqual({
      filters: { status: "handled", days: 30 },
      cursor: { handled: true, createdAt: at, id },
    });
    expect(parseQueueQuery({ estado: "", periodo: "31", apos: "ontem", apos_id: id, apos_estado: "novo" })).toEqual(everything);
    expect(parseQueueQuery({ estado: ["novo", "tratado"], apos: at })).toEqual(everything);
  });

  it("monta o endereço e volta ao mesmo lugar", () => {
    expect(queueHref(everything)).toBe("/conta/relatos");
    const query = { filters: { status: "new" as const, days: 7 as const }, cursor: { handled: false, createdAt: at, id } };
    const href = queueHref(query, { feito: "tratado" });
    expect(href.startsWith("/conta/relatos?")).toBe(true);
    const params = Object.fromEntries(new URL(href, "http://x").searchParams);
    expect(params).toMatchObject({ estado: "novo", periodo: "7", feito: "tratado" });
    expect(parseQueueQuery(params)).toEqual(query);
  });
});

describe("relatos de problema no servidor", () => {
  it("pede uma linha a mais para saber se há próxima página, e devolve a posição do último mostrado", async () => {
    const rows = Array.from({ length: 21 }, (_, n) => ({
      id: `0b6f2d4e-3c1a-4f8e-9d2b-7a5c6e1f0a${String(n).padStart(2, "0")}`, reporter_id: id, display_name_enc: null, route: "/inicio", message: `m${n}`,
      status: "handled", created_at: at,
    }));
    const fake = client({ data: rows });
    const rpc = vi.spyOn(fake, "rpc");
    const page = await readProblemReportQueue(fake, { filters: { status: "handled", days: 7 }, cursor: { handled: true, createdAt: at, id } }, deps, new Date("2026-12-12T12:00:00Z"));
    expect(rpc).toHaveBeenCalledWith("problem_report_queue", {
      p_status: "handled", p_since: "2026-12-05T12:00:00.000Z", p_after_handled: true, p_after_created: at, p_after_id: id, p_limit: 21,
    });
    expect(page.reports).toHaveLength(20);
    expect(page.next).toEqual({ handled: true, createdAt: at, id: rows[19]!.id });
  });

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
    await expect(readProblemReportQueue(client({ error: { code: "42501" } }), everything, deps)).rejects.toThrow();
  });

  it("a fila traz o autor decifrado", async () => {
    const row = { id, reporter_id: id, display_name_enc: "v1.x", route: "/inicio", message: "m", status: "new", created_at: "2026-12-12T10:00:00Z" };
    expect(await readProblemReportQueue(client({ data: [row] }), everything, deps)).toEqual({
      reports: [{ id, author: "Pessoa Fictícia", route: "/inicio", message: "m", status: "new", createdAt: "2026-12-12T10:00:00Z" }],
      next: null,
    });
  });

  it("marcar sem permissão (nenhuma linha) ou com entrada inválida → não", async () => {
    expect(await setProblemReportStatus(client({ data: [{ id }] }), { id, status: "handled" }, deps)).toBe(true);
    expect(await setProblemReportStatus(client({ data: [] }), { id, status: "handled" }, deps)).toBe(false);
    expect(await setProblemReportStatus(client({ data: [{ id }] }), { id, status: "outro" }, deps)).toBe(false);
  });
});
