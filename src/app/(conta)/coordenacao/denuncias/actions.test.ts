// Ações das denúncias (ADR 0023 §9): abrir pede motivo da lista e é o banco que decide; quem mandou cada mensagem sai
// da fila lida no servidor, nunca do formulário.
import { beforeEach, describe, expect, it, vi } from "vitest";

const REPORT = "99999999-2222-4333-8444-555555555555";
const report = { id: REPORT, reporter: { id: "r", name: "Joana" }, reported: null };
const readReports = vi.fn(async (): Promise<unknown> => [report]);
const openReportedConversation = vi.fn(async () => ({ status: "open", messages: [] }));
const resolveReport = vi.fn(async () => ({ status: "done" }) as { status: string; error?: string });

vi.mock("@config/instance", () => ({ instance: { messages: { enabled: true } } }));
vi.mock("@/modules/messages/server/reports", () => ({ readReports, openReportedConversation, resolveReport }));
vi.mock("@/server/auth/session", () => ({ requireUserClient: async () => ({ user: { id: "u" }, client: {} }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const { openReportAction, resolveReportAction } = await import("./actions");
const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};
const idle = { status: "idle" } as const;

beforeEach(() => {
  readReports.mockClear();
  openReportedConversation.mockClear();
  resolveReport.mockReset().mockImplementation(async () => ({ status: "done" }));
});

describe("abrir", () => {
  it("abre com o motivo escolhido e as pessoas da fila", async () => {
    await expect(openReportAction(idle, form({ denuncia: REPORT, motivo: "threat", reporterId: "forjado" }))).resolves.toMatchObject({ status: "open" });
    expect(openReportedConversation).toHaveBeenCalledWith({}, { id: REPORT, reporterId: "r", reportedId: null }, "threat");
  });
  it("sem motivo não abre", async () => {
    await expect(openReportAction(idle, form({ denuncia: REPORT, motivo: "" }))).resolves.toEqual({ status: "error", error: "reason" });
    expect(openReportedConversation).not.toHaveBeenCalled();
  });
  it("denúncia fora da fila é indisponível; id inválido é não encontrada", async () => {
    readReports.mockImplementationOnce(async () => []);
    await expect(openReportAction(idle, form({ denuncia: REPORT, motivo: "spam" }))).resolves.toEqual({ status: "error", error: "unavailable" });
    await expect(openReportAction(idle, form({ denuncia: "1", motivo: "spam" }))).rejects.toThrow("NOT_FOUND");
    expect(openReportedConversation).not.toHaveBeenCalled();
  });
});

describe("encerrar", () => {
  it("volta para a fila com o resultado", async () => {
    await expect(resolveReportAction(form({ denuncia: REPORT, desfecho: "action_taken" }))).rejects.toThrow("REDIRECT:/coordenacao/denuncias?ok=resolved");
    resolveReport.mockImplementation(async () => ({ status: "error", error: "unavailable" }));
    await expect(resolveReportAction(form({ denuncia: REPORT, desfecho: "dismissed" }))).rejects.toThrow("erro=unavailable");
  });
  it("desfecho fora da lista é não encontrada", async () => {
    await expect(resolveReportAction(form({ denuncia: REPORT, desfecho: "talvez" }))).rejects.toThrow("NOT_FOUND");
    expect(resolveReport).not.toHaveBeenCalled();
  });
});
