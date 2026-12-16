// Denúncias na coordenação (ADR 0023 §9): quem abre é o banco que decide; a tela recebe a conversa decifrada, dizendo
// quem mandou cada mensagem e qual foi a denunciada, e nada disso vai para log.
import { describe, expect, it, vi } from "vitest";
import type { MessagesClient } from "./messages";
import { openReportedConversation, readReports, resolveReport } from "./reports";

const REPORT = "99999999-2222-4333-8444-555555555555";
const REPORTER = "0b6f2d4e-3c1a-4f8e-9d2b-7a5c6e1f0a93";
const REPORTED = "7d1c0a2b-9e8f-4a6b-8c5d-3e2f1a0b9c8d";
const AT = "2026-12-12T12:00:00+00:00";
const row = {
  id: REPORT, reason: "threat", about_message: true, created_at: AT,
  reporter_id: REPORTER, reporter_name_enc: "enc:Joana", reported_id: REPORTED, reported_name_enc: "quebrado",
};

const deps = () => ({
  decrypt: vi.fn(async (value: string) => {
    if (!value.startsWith("enc:")) throw new Error("ilegível");
    return value.slice(4);
  }),
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
});
type Reply = { data: unknown; error: { code?: string } | null };
const client = (replies: Record<string, Reply>) => {
  const rpc = vi.fn(async (name: string) => replies[name] ?? { data: null, error: null });
  return { rpc } as unknown as MessagesClient & { rpc: typeof rpc };
};

describe("fila", () => {
  it("decifra os nomes; o que não decifra vira nulo", async () => {
    const reports = await readReports(client({ message_reports_to_review: { data: [row], error: null } }), deps());
    expect(reports).toEqual([
      { id: REPORT, reason: "threat", aboutMessage: true, at: AT, reporter: { id: REPORTER, name: "Joana" }, reported: { id: REPORTED, name: null } },
    ]);
  });
  it("conta excluída fica sem pessoa; falha na leitura é nulo", async () => {
    const gone = { ...row, reporter_id: null, reporter_name_enc: null };
    const reports = await readReports(client({ message_reports_to_review: { data: [gone], error: null } }), deps());
    expect(reports?.[0]?.reporter).toBeNull();
    await expect(readReports(client({ message_reports_to_review: { data: null, error: { code: "XX000" } } }), deps())).resolves.toBeNull();
  });
});

describe("abrir", () => {
  const conversation = {
    about: "m2",
    messages: [
      ["m1", REPORTER, "enc:Oi", AT],
      ["m2", REPORTED, "enc:ameaça", AT],
      ["m3", null, null, AT],
    ],
  };

  it("manda o motivo e devolve quem mandou cada uma e a denunciada", async () => {
    const db = client({ open_reported_conversation: { data: conversation, error: null } });
    const d = deps();
    await expect(openReportedConversation(db, { id: REPORT, reporterId: REPORTER, reportedId: REPORTED }, "threat", d)).resolves.toEqual({
      status: "open",
      messages: [
        { id: "m1", author: "reporter", text: "Oi", at: AT, reported: false },
        { id: "m2", author: "reported", text: "ameaça", at: AT, reported: true },
        { id: "m3", author: "gone", text: null, at: AT, reported: false },
      ],
    });
    expect(db.rpc).toHaveBeenCalledWith("open_reported_conversation", { p_report: REPORT, p_reason: "threat" });
    expect(JSON.stringify([d.log.error.mock.calls, d.log.warn.mock.calls])).not.toContain("ameaça");
  });
  it("recusa do banco é indisponível", async () => {
    const db = client({ open_reported_conversation: { data: null, error: { code: "PT422" } } });
    await expect(openReportedConversation(db, { id: REPORT, reporterId: null, reportedId: null }, "spam", deps())).resolves.toEqual({
      status: "error",
      error: "unavailable",
    });
  });
});

describe("encerrar", () => {
  it("manda o desfecho", async () => {
    const db = client({});
    await expect(resolveReport(db, REPORT, "dismissed", deps())).resolves.toEqual({ status: "done" });
    expect(db.rpc).toHaveBeenCalledWith("resolve_message_report", { p_report: REPORT, p_outcome: "dismissed" });
  });
});
