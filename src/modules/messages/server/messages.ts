// Mensagens diretas no servidor (ADR 0023). Cliente com o JWT de quem está logado (R14): quem lê e quem grava é o banco
// que decide. O texto vai ao banco cifrado com o AAD do id da própria mensagem (ADR 0003); o nome buscado não vai ao
// banco. Nada daqui escreve texto, nome ou termo em log (R11): só o código do erro.
import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { instance } from "@config/instance";
import { normalizedNameHas, normalizePersonName } from "@/modules/skills";
import { decryptField, encryptField, signQuestionnaireMessage, type FieldContext } from "@/server/crypto";
import { log as appLog, type Logger } from "@/server/log";
import { conversationPulse, inboxPulse, type Pulse } from "../domain/pulse";
import { daysUntilErase, maxRecipients, messageError, type MessageError, type ReportReason } from "../domain/message";

type DbError = { code?: string; message?: string; details?: string };
type Result = PromiseLike<{ data: unknown; error: DbError | null }>;
type Query = Result & {
  select(columns: string): Query;
  eq(column: string, value: string): Query;
  lt(column: string, value: string): Query;
  order(column: string, options: { ascending: boolean }): Query;
  limit(count: number): Result;
};
export type MessagesClient = {
  from(table: "messages" | "conversation_participants"): Query;
  rpc(name: string, args?: Record<string, unknown>): Result;
};

export type Deps = {
  encrypt: (text: string, context: FieldContext) => Promise<string>;
  decrypt: (value: string, context: FieldContext) => Promise<string>;
  sign: (message: string) => string;
  log: Logger;
  now: () => Date;
  newId: () => string;
};
export const defaultDeps: Deps = {
  encrypt: encryptField,
  decrypt: decryptField,
  sign: signQuestionnaireMessage,
  log: appLog,
  now: () => new Date(),
  newId: randomUUID,
};

export type Failure = { status: "error" } & MessageError;
export type Outcome = { status: "done" } | Failure;

export const errorCode = (error: DbError) => error.code?.slice(0, 16) ?? "unknown";

function failure(event: string, error: DbError, log: Logger): Failure {
  const parsed = messageError(error);
  if (parsed.error === "failed") log.error(event, { reason: errorCode(error) });
  return { status: "error", ...parsed };
}

/** O que não decifra vira nulo: a tela diz que está ilegível, o resto segue. */
async function open(value: string | null, context: FieldContext, deps: Deps): Promise<string | null> {
  if (value === null) return null;
  try {
    return await deps.decrypt(value, context);
  } catch {
    deps.log.warn("message_field_unreadable", { column: context.column });
    return null;
  }
}
export const openName = (value: string | null, id: string | null, deps: Deps) =>
  id === null ? Promise.resolve(null) : open(value, { table: "profiles", column: "display_name_enc", rowId: id }, deps);
export const openBody = (value: string | null, id: string, deps: Deps) => open(value, { table: "messages", column: "body_enc", rowId: id }, deps);

const timestamp = z.string();

export async function sendMessage(client: MessagesClient, to: string, text: string, deps: Deps = defaultDeps): Promise<{ status: "done"; conversationId: string } | Failure> {
  const id = deps.newId();
  const body = await deps.encrypt(text, { table: "messages", column: "body_enc", rowId: id });
  const { data, error } = await client.rpc("send_message", { p_to: to, p_message_id: id, p_body_enc: body });
  if (error) return failure("message_send_failed", error, deps.log);
  return { status: "done", conversationId: z.string().parse(data) };
}

const inboxRows = z.array(
  z.object({
    conversation_id: z.string(),
    peer_id: z.string().nullable(),
    peer_name_enc: z.string().nullable(),
    last_message_at: timestamp,
    message_id: z.string(),
    body_enc: z.string().nullable(),
    from_me: z.boolean(),
    created_at: timestamp,
    read_at: timestamp.nullable(),
    unread: z.number(),
  }),
);

export type InboxCursor = { before: string; beforeId: string };
export type InboxItem = {
  conversationId: string;
  peerName: string | null;
  /** Conta excluída. */
  peerGone: boolean;
  preview: string | null;
  erased: boolean;
  fromMe: boolean;
  at: string;
  read: boolean;
  unread: number;
};
export type Inbox = { ok: true; items: InboxItem[]; next: InboxCursor | null } | { ok: false };

const inboxPage = 20;

export async function readInbox(client: MessagesClient, cursor: InboxCursor | null, deps: Deps = defaultDeps): Promise<Inbox> {
  const { data, error } = await client.rpc("inbox", { p_before: cursor?.before ?? null, p_before_id: cursor?.beforeId ?? null, p_limit: inboxPage + 1 });
  const rows = inboxRows.safeParse(data);
  if (error || !rows.success) {
    deps.log.error("message_inbox_failed", { reason: error ? errorCode(error) : "shape" });
    return { ok: false };
  }
  const page = rows.data.slice(0, inboxPage);
  const last = rows.data.length > inboxPage ? page.at(-1) : undefined;
  const items = await Promise.all(
    page.map(async (row): Promise<InboxItem> => ({
      conversationId: row.conversation_id,
      peerName: await openName(row.peer_name_enc, row.peer_id, deps),
      peerGone: row.peer_id === null,
      preview: await openBody(row.body_enc, row.message_id, deps),
      erased: row.body_enc === null,
      fromMe: row.from_me,
      at: row.created_at,
      read: row.read_at !== null,
      unread: row.unread,
    })),
  );
  return { ok: true, items, next: last ? { before: last.last_message_at, beforeId: last.conversation_id } : null };
}

const peerRows = z.array(
  z.object({
    conversation_id: z.string().nullable(),
    peer_id: z.string(),
    name_enc: z.string().nullable(),
    house_key: z.string().nullable(),
    i_blocked: z.boolean(),
    received: z.boolean(),
  }),
);

export type Peer = { id: string; name: string | null; house: string | null; blocked: boolean; received: boolean };

/** Quem é a outra pessoa, para o cabeçalho. Nulo se ela não pode ser mostrada (ou a leitura falhou). */
export async function readPeer(client: MessagesClient, memberId: string, deps: Deps = defaultDeps): Promise<(Peer & { conversationId: string | null }) | null> {
  const { data, error } = await client.rpc("message_peer", { p_member: memberId });
  if (error) {
    deps.log.error("message_peer_failed", { reason: errorCode(error) });
    return null;
  }
  const row = peerRows.parse(data ?? [])[0];
  if (!row) return null;
  return {
    id: row.peer_id,
    name: await openName(row.name_enc, row.peer_id, deps),
    house: row.house_key,
    blocked: row.i_blocked,
    received: row.received,
    conversationId: row.conversation_id,
  };
}

const participantRows = z.array(z.object({ peer_id: z.string().nullable() }));
const messageRows = z.array(
  z.object({
    id: z.string(),
    sender_id: z.string().nullable(),
    body_enc: z.string().nullable(),
    created_at: timestamp,
    read_at: timestamp.nullable(),
    erased_at: timestamp.nullable(),
  }),
);

export type ShownMessage = {
  id: string;
  fromMe: boolean;
  text: string | null;
  erased: boolean;
  at: string;
  read: boolean;
  /** Em quantos dias some, só perto do prazo. */
  erasesInDays: number | null;
};
export type Conversation = {
  id: string;
  /** Nulo: conta excluída. */
  peer: Peer | null;
  messages: ShownMessage[];
  /** A data da mais antiga mostrada, quando há anteriores. */
  olderBefore: string | null;
};

const conversationPage = 50;

/** Nulo se a conversa não é de quem pede (ou a leitura falhou): a tela responde "não encontrada". */
export async function readConversation(
  client: MessagesClient,
  userId: string,
  conversationId: string,
  before: string | null = null,
  deps: Deps = defaultDeps,
): Promise<Conversation | null> {
  const own = await client.from("conversation_participants").select("peer_id").eq("conversation_id", conversationId).limit(1);
  const participant = participantRows.safeParse(own.data).data?.[0];
  if (own.error || !participant) return null;
  let query = client.from("messages").select("id, sender_id, body_enc, created_at, read_at, erased_at").eq("conversation_id", conversationId);
  if (before !== null) query = query.lt("created_at", before);
  const [peer, list] = await Promise.all([
    participant.peer_id === null ? null : readPeer(client, participant.peer_id, deps),
    query.order("created_at", { ascending: false }).limit(conversationPage + 1),
  ]);
  if (list.error) {
    deps.log.error("message_conversation_failed", { reason: errorCode(list.error) });
    return null;
  }
  const rows = messageRows.parse(list.data);
  const page = rows.slice(0, conversationPage).reverse();
  const now = deps.now();
  const messages = await Promise.all(
    page.map(async (row): Promise<ShownMessage> => ({
      id: row.id,
      fromMe: row.sender_id === userId,
      text: await openBody(row.body_enc, row.id, deps),
      erased: row.erased_at !== null,
      at: row.created_at,
      read: row.read_at !== null,
      erasesInDays: daysUntilErase(row.created_at, instance.messages.retentionDays, now),
    })),
  );
  const shownPeer = peer && { id: peer.id, name: peer.name, house: peer.house, blocked: peer.blocked, received: peer.received };
  return { id: conversationId, peer: shownPeer, messages, olderBefore: rows.length > conversationPage ? (page[0]?.created_at ?? null) : null };
}

/** [id, nome cifrado, casa]. */
const recipientRows = z.array(z.tuple([z.string(), z.string().nullable(), z.string()]));
export type Recipient = { id: string; name: string; house: string };
export type Recipients = { ok: true; people: Recipient[]; truncated: boolean } | ({ ok: false } & MessageError);

/** Quantos nomes se decifram de cada vez. */
const decryptBatch = 1000;

export async function findRecipients(client: MessagesClient, userId: string, term: string, deps: Deps = defaultDeps): Promise<Recipients> {
  const issuedAt = Math.floor(deps.now().getTime() / 1000);
  const { data, error } = await client.rpc("message_recipients", {
    p_issued_at: issuedAt,
    p_signature: deps.sign(`message_recipients|${userId}|${issuedAt}`),
  });
  if (error) {
    const reason = messageError(error);
    if (reason.error === "failed") deps.log.error("message_search_failed", { reason: errorCode(error) });
    return { ok: false, ...reason };
  }
  const rows = recipientRows.parse(data);
  const words = normalizePersonName(term).split(" ");
  const found: (Recipient & { key: string })[] = [];
  for (let from = 0; from < rows.length; from += decryptBatch) {
    await Promise.all(
      rows.slice(from, from + decryptBatch).map(async ([id, encrypted, house]) => {
        const name = await openName(encrypted, id, deps);
        // Some da busca: o log diz de quem e por quê, nunca o nome (R11).
        if (name === null) return deps.log.warn("message_recipient_skipped", { profile: id, reason: encrypted === null ? "missing" : "unreadable" });
        const key = normalizePersonName(name);
        if (normalizedNameHas(key, words)) found.push({ id, name, house, key });
      }),
    );
  }
  found.sort((a, b) => a.key.localeCompare(b.key, "pt-BR") || a.id.localeCompare(b.id));
  const people = found.slice(0, maxRecipients).map(({ id, name, house }) => ({ id, name, house }));
  return { ok: true, people, truncated: found.length > maxRecipients };
}

async function call(client: MessagesClient, name: string, args: Record<string, unknown>, deps: Deps): Promise<Outcome> {
  const { error } = await client.rpc(name, args);
  return error ? failure("message_action_failed", error, deps.log) : { status: "done" };
}

/** Consulta periódica: só ids e estados, com o mesmo acesso (RLS). Nada de texto nem decifragem. Nulo na falha. */
export async function readConversationPulse(client: MessagesClient, userId: string, conversationId: string, deps: Deps = defaultDeps): Promise<Pulse | null> {
  const { data, error } = await client
    .from("messages")
    .select("id, sender_id, created_at, read_at, erased_at")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: false })
    .limit(conversationPage);
  const rows = messageRows.element.omit({ body_enc: true }).array().safeParse(data);
  if (error || !rows.success) {
    deps.log.error("message_pulse_failed", { reason: error ? errorCode(error) : "shape" });
    return null;
  }
  return conversationPulse(rows.data.map((row) => ({ id: row.id, fromMe: row.sender_id === userId, at: row.created_at, read: row.read_at !== null, erased: row.erased_at !== null })));
}

export async function readInboxPulse(client: MessagesClient, deps: Deps = defaultDeps): Promise<Pulse | null> {
  const { data, error } = await client.rpc("inbox", { p_before: null, p_before_id: null, p_limit: inboxPage });
  const rows = inboxRows.safeParse(data);
  if (error || !rows.success) {
    deps.log.error("message_pulse_failed", { reason: error ? errorCode(error) : "shape" });
    return null;
  }
  return inboxPulse(
    rows.data.map((row) => ({ conversationId: row.conversation_id, fromMe: row.from_me, at: row.created_at, read: row.read_at !== null, erased: row.body_enc === null, unread: row.unread })),
  );
}

export const markConversationRead = (client: MessagesClient, conversation: string, until: string, deps: Deps = defaultDeps) =>
  call(client, "mark_conversation_read", { p_conversation: conversation, p_until: until }, deps);
export const deleteMessageForMe = (client: MessagesClient, message: string, deps: Deps = defaultDeps) =>
  call(client, "delete_message_for_me", { p_message: message }, deps);
export const deleteMessageForBoth = (client: MessagesClient, message: string, deps: Deps = defaultDeps) =>
  call(client, "delete_message_for_both", { p_message: message }, deps);
export const deleteConversationForMe = (client: MessagesClient, conversation: string, deps: Deps = defaultDeps) =>
  call(client, "delete_conversation_for_me", { p_conversation: conversation }, deps);
export const blockMember = (client: MessagesClient, member: string, deps: Deps = defaultDeps) =>
  call(client, "block_member_messages", { p_member: member }, deps);
export const unblockMember = (client: MessagesClient, member: string, deps: Deps = defaultDeps) =>
  call(client, "unblock_member_messages", { p_member: member }, deps);
export const reportMessage = (client: MessagesClient, message: string, reason: ReportReason | null, deps: Deps = defaultDeps) =>
  call(client, "report_message", { p_message: message, p_reason: reason }, deps);
export const reportConversation = (client: MessagesClient, conversation: string, reason: ReportReason | null, deps: Deps = defaultDeps) =>
  call(client, "report_conversation", { p_conversation: conversation, p_reason: reason }, deps);

const blockedRows = z.array(z.object({ id: z.string(), name_enc: z.string().nullable(), created_at: timestamp }));
export type BlockedMember = { id: string; name: string | null; since: string };

/** Nulo se a leitura falhou: a tela diz o erro em vez de "ninguém". */
export async function readBlockedMembers(client: MessagesClient, deps: Deps = defaultDeps): Promise<BlockedMember[] | null> {
  const { data, error } = await client.rpc("blocked_members");
  const rows = blockedRows.safeParse(data);
  if (error || !rows.success) {
    deps.log.error("message_blocked_list_failed", { reason: error ? errorCode(error) : "shape" });
    return null;
  }
  return Promise.all(rows.data.map(async (row) => ({ id: row.id, name: await openName(row.name_enc, row.id, deps), since: row.created_at })));
}

/** Só o número para o aviso; na falha, nenhum aviso. */
export async function countUnreadMessages(client: MessagesClient): Promise<number> {
  const { data, error } = await client.rpc("unread_messages");
  return !error && typeof data === "number" ? data : 0;
}
