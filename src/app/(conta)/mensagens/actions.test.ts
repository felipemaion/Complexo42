// Ações das mensagens (ADR 0023): o bloqueio não depende da denúncia, a recusa diz quando tentar de novo, e id que não
// é id é "não encontrada", nunca erro do servidor.
import { beforeEach, describe, expect, it, vi } from "vitest";

const CONVERSATION = "11111111-2222-4333-8444-555555555555";
const PEER = "7d1c0a2b-9e8f-4a6b-8c5d-3e2f1a0b9c8d";
const PATH = `/mensagens/${CONVERSATION}`;

type Outcome = { status: "done" } | { status: "error"; error: "rate_limited" | "failed" | "unavailable"; minutes?: number };
const blockMember = vi.fn(async (): Promise<Outcome> => ({ status: "done" }));
const reportConversation = vi.fn(async (): Promise<Outcome> => ({ status: "done" }));
const unblockMember = vi.fn(async (): Promise<Outcome> => ({ status: "done" }));

const sendMessage = vi.fn(async () => ({ status: "done", conversationId: CONVERSATION }));

vi.mock("@config/instance", () => ({ instance: { messages: { enabled: true } } }));
vi.mock("@/modules/messages/server/messages", () => ({ blockMember, reportConversation, unblockMember, markConversationRead: vi.fn(), sendMessage }));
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

const { blockAction, markReadAction, reportConversationAction, sendMessageAction, unblockAction } = await import("./actions");

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}
const block = (extra: Record<string, string> = {}) => blockAction(form({ conversa: CONVERSATION, pessoa: PEER, ...extra }));

beforeEach(() => {
  for (const mock of [blockMember, reportConversation, unblockMember]) mock.mockReset().mockImplementation(async () => ({ status: "done" }));
});

describe("blockAction", () => {
  it("só bloqueia", async () => {
    await expect(block()).rejects.toThrow(`REDIRECT:${PATH}?ok=blocked`);
    expect(blockMember).toHaveBeenCalledWith({}, PEER);
    expect(reportConversation).not.toHaveBeenCalled();
  });
  it("bloqueia primeiro e depois denuncia, com o motivo da lista", async () => {
    await expect(block({ denunciar: "1", motivo: "threat" })).rejects.toThrow(`REDIRECT:${PATH}?ok=blockedAndReported`);
    expect(reportConversation).toHaveBeenCalledWith({}, CONVERSATION, "threat");
    expect(blockMember.mock.invocationCallOrder[0]!).toBeLessThan(reportConversation.mock.invocationCallOrder[0]!);
  });
  it("denúncia recusada pelo limite: a pessoa fica bloqueada e a tela recebe os minutos", async () => {
    reportConversation.mockImplementation(async () => ({ status: "error", error: "rate_limited", minutes: 42 }));
    await expect(block({ denunciar: "1" })).rejects.toThrow(`REDIRECT:${PATH}?erro=blockedNotReported&min=42`);
  });
  it("denúncia recusada por outro motivo: sem minutos", async () => {
    reportConversation.mockImplementation(async () => ({ status: "error", error: "failed" }));
    await expect(block({ denunciar: "1" })).rejects.toThrow(new RegExp(`REDIRECT:.*erro=blockedNotReported$`));
  });
  it("bloqueio recusado não tenta denunciar", async () => {
    blockMember.mockImplementation(async () => ({ status: "error", error: "unavailable" }));
    await expect(block({ denunciar: "1" })).rejects.toThrow(`REDIRECT:${PATH}?erro=unavailable`);
    expect(reportConversation).not.toHaveBeenCalled();
  });
});

describe("denunciar a conversa de quem já está bloqueado", () => {
  it("volta para a conversa", async () => {
    await expect(reportConversationAction(form({ conversa: CONVERSATION, motivo: "spam" }))).rejects.toThrow(`REDIRECT:${PATH}?ok=reported`);
    expect(reportConversation).toHaveBeenCalledWith({}, CONVERSATION, "spam");
  });
});

describe("desbloquear", () => {
  it("volta para a conversa de onde veio; sem ela, para a lista", async () => {
    await expect(unblockAction(form({ pessoa: PEER, conversa: CONVERSATION }))).rejects.toThrow(`REDIRECT:${PATH}?ok=unblocked`);
    await expect(unblockAction(form({ pessoa: PEER }))).rejects.toThrow("REDIRECT:/conta/bloqueados?ok=unblocked");
  });
});

describe("id inválido", () => {
  it("é não encontrada, e nada vai ao banco", async () => {
    await expect(blockAction(form({ conversa: "1", pessoa: PEER }))).rejects.toThrow("NOT_FOUND");
    await expect(blockAction(form({ conversa: CONVERSATION, pessoa: "x" }))).rejects.toThrow("NOT_FOUND");
    await expect(markReadAction(CONVERSATION, "ontem")).rejects.toThrow("NOT_FOUND");
    expect(blockMember).not.toHaveBeenCalled();
  });
});

describe("enviar", () => {
  const send = (extra: Record<string, string> = {}) => sendMessageAction({ draft: "" }, form({ para: PEER, texto: "Oi", ...extra }));
  // Na conversa aberta, quem limpa o campo é o próprio envio: a tela se atualiza sozinha e não pode apagar rascunho.
  it("na conversa aberta, responde com o campo vazio, sem recarregar a tela", async () => {
    await expect(send({ conversa: CONVERSATION })).resolves.toEqual({ draft: "" });
  });
  it("de 'Nova mensagem', leva à conversa", async () => {
    await expect(send()).rejects.toThrow(`REDIRECT:${PATH}`);
  });
});
