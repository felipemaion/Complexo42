// Mensagens no servidor (ADR 0023): o texto só vai ao banco cifrado com o AAD do id da própria mensagem, o termo da
// busca nunca vai ao banco, e nada disso vai para log.
import { describe, expect, it, vi } from "vitest";
import { findRecipients, readConversationPulse, readInboxPulse, readConversation, readInbox, sendMessage, type MessagesClient } from "./messages";

const ME = "0b6f2d4e-3c1a-4f8e-9d2b-7a5c6e1f0a93";
const PEER = "7d1c0a2b-9e8f-4a6b-8c5d-3e2f1a0b9c8d";
const CONVERSATION = "11111111-2222-4333-8444-555555555555";
const AT = "2026-12-12T12:00:00+00:00";

const deps = () => ({
  encrypt: vi.fn(async (text: string, context: { rowId: string }) => `enc:${context.rowId}:${text}`),
  decrypt: vi.fn(async (value: string) => {
    if (!value.startsWith("enc:")) throw new Error("ilegível");
    return value.split(":").slice(2).join(":");
  }),
  sign: vi.fn((message: string) => `assinado(${message})`),
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  now: () => new Date(AT),
  newId: () => "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
});

type Reply = { data: unknown; error: { code?: string; message?: string; details?: string } | null };
function client(replies: Record<string, Reply>, rows: unknown[] = []) {
  const rpc = vi.fn(async (name: string) => replies[name] ?? { data: null, error: null });
  const query = {
    select: () => query,
    eq: () => query,
    lt: () => query,
    order: () => query,
    limit: async () => ({ data: rows, error: null }),
  };
  const own = { ...query, limit: async () => ({ data: [{ peer_id: PEER }], error: null }) };
  own.select = () => own;
  own.eq = () => own;
  return { rpc, from: vi.fn((table: string) => (table === "messages" ? query : own)) } as unknown as MessagesClient & { rpc: typeof rpc };
}

describe("enviar", () => {
  it("cifra com o id novo como AAD e manda só o cifrado", async () => {
    const d = deps();
    const db = client({ send_message: { data: CONVERSATION, error: null } });
    await expect(sendMessage(db, PEER, "Oi", d)).resolves.toEqual({ status: "done", conversationId: CONVERSATION });
    expect(d.encrypt).toHaveBeenCalledWith("Oi", { table: "messages", column: "body_enc", rowId: d.newId() });
    expect(db.rpc).toHaveBeenCalledWith("send_message", { p_to: PEER, p_message_id: d.newId(), p_body_enc: `enc:${d.newId()}:Oi` });
  });
  it("repassa o limite e não registra o texto", async () => {
    const d = deps();
    const db = client({ send_message: { data: null, error: { code: "54000", details: "7" } } });
    await expect(sendMessage(db, PEER, "segredo", d)).resolves.toEqual({ status: "error", error: "rate_limited", minutes: 7 });
    expect(JSON.stringify([d.log.error.mock.calls, d.log.warn.mock.calls])).not.toContain("segredo");
  });
});

describe("caixa e conversa", () => {
  it("decifra o nome e o trecho; o que não decifra vira nulo", async () => {
    const d = deps();
    const row = {
      conversation_id: CONVERSATION, peer_id: PEER, peer_name_enc: `enc:${PEER}:Joana`, last_message_at: AT,
      message_id: "m1", body_enc: "quebrado", from_me: false, created_at: AT, read_at: null, unread: 2,
    };
    const inbox = await readInbox(client({ inbox: { data: [row], error: null } }), null, d);
    expect(inbox).toEqual({
      ok: true,
      next: null,
      items: [{ conversationId: CONVERSATION, peerName: "Joana", peerGone: false, preview: null, erased: false, fromMe: false, at: AT, read: false, unread: 2 }],
    });
  });
  it("a falha de leitura é erro, nunca caixa vazia", async () => {
    await expect(readInbox(client({ inbox: { data: null, error: { code: "XX000" } } }), null, deps())).resolves.toEqual({ ok: false });
  });
  it("a conversa sai em ordem de envio, com a apagada sem texto", async () => {
    const rows = [
      { id: "m2", sender_id: ME, body_enc: null, created_at: "2026-12-12T11:00:00+00:00", read_at: AT, erased_at: AT },
      { id: "m1", sender_id: PEER, body_enc: "enc:m1:Oi", created_at: "2026-12-12T10:00:00+00:00", read_at: null, erased_at: null },
    ];
    const db = client({ message_peer: { data: [{ conversation_id: CONVERSATION, peer_id: PEER, name_enc: `enc:${PEER}:Joana`, house_key: "casa", i_blocked: false, received: true }], error: null } }, rows);
    const view = await readConversation(db, ME, CONVERSATION, null, deps());
    expect(view?.messages.map((m) => [m.id, m.text, m.fromMe, m.erased])).toEqual([["m1", "Oi", false, false], ["m2", null, true, true]]);
    expect(view?.peer).toEqual({ id: PEER, name: "Joana", house: "casa", blocked: false, received: true });
  });
});

describe("buscar para quem escrever", () => {
  // O banco devolve um valor só, de tuplas [id, nome cifrado, casa]: a API cortaria um conjunto em 1000 linhas.
  const names = [
    [PEER, `enc:${PEER}:Joana Lima`, "casa"],
    [ME, `enc:${ME}:João Souza`, "casa"],
  ];
  it("assina por quem busca e a hora, filtra aqui e não manda o termo ao banco", async () => {
    const d = deps();
    const db = client({ message_recipients: { data: names, error: null } });
    const result = await findRecipients(db, ME, "joao", d);
    expect(result).toEqual({ ok: true, people: [{ id: ME, name: "João Souza", house: "casa" }], truncated: false });
    const issued = Math.floor(d.now().getTime() / 1000);
    expect(d.sign).toHaveBeenCalledWith(`message_recipients|${ME}|${issued}`);
    expect(db.rpc).toHaveBeenCalledWith("message_recipients", { p_issued_at: issued, p_signature: `assinado(message_recipients|${ME}|${issued})` });
    expect(JSON.stringify(db.rpc.mock.calls)).not.toContain("joao");
  });
  it("o nome que não abre fica de fora, e o log diz o perfil e o motivo, sem nome", async () => {
    const d = deps();
    const rows = [...names, ["p-corrompido", "lixo", "casa"], ["p-vazio", null, "casa"]];
    const result = await findRecipients(client({ message_recipients: { data: rows, error: null } }), ME, "joana", d);
    expect(result.ok && result.people.map((person) => person.id)).toEqual([PEER]);
    expect(d.log.warn).toHaveBeenCalledWith("message_recipient_skipped", { profile: "p-corrompido", reason: "unreadable" });
    expect(d.log.warn).toHaveBeenCalledWith("message_recipient_skipped", { profile: "p-vazio", reason: "missing" });
    expect(JSON.stringify(d.log.warn.mock.calls)).not.toContain("Joana");
  });
  it("no máximo 20, avisando que há mais", async () => {
    const many = Array.from({ length: 25 }, (_, i) => [`p${i}`, `enc:p${i}:Joana ${String(i).padStart(2, "0")}`, "casa"]);
    const result = await findRecipients(client({ message_recipients: { data: many, error: null } }), ME, "joana", deps());
    expect(result.ok && [result.people.length, result.truncated]).toEqual([20, true]);
  });
});

describe("consulta leve para atualizar a tela", () => {
  it("conversa: só ids e estados, sem pedir nem decifrar texto", async () => {
    const d = deps();
    const rows = [{ id: "m1", sender_id: PEER, created_at: AT, read_at: null, erased_at: null }];
    const pulse = await readConversationPulse(client({}, rows), ME, CONVERSATION, d);
    expect(pulse).toEqual({ version: "m1:00", incoming: AT });
    expect(d.decrypt).not.toHaveBeenCalled();
  });
  it("caixa: sem decifrar; na falha, nulo (a tela fica como está)", async () => {
    const d = deps();
    const failed = client({ inbox: { data: null, error: { code: "XX000" } } });
    expect(await readInboxPulse(failed, d)).toBeNull();
    const empty = client({ inbox: { data: [], error: null } });
    expect(await readInboxPulse(empty, d)).toEqual({ version: "", incoming: "" });
    expect(d.decrypt).not.toHaveBeenCalled();
  });
});
