"use server";
// Ações das mensagens (ADR 0023). Sessão (JWT, R14); quem pode o quê é o banco que decide (R15). Os ids e o motivo vêm
// do navegador e só passam pelo formato; o texto nunca volta em URL nem vai para log.
import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { instance } from "@config/instance";
import type { SendState } from "@/modules/messages/components/composer";
import type { SearchState } from "@/modules/messages/components/recipient-search";
import { parseMessageText, parseRecipientTerm, parseReportReason } from "@/modules/messages/domain/message";
import type { Pulse } from "@/modules/messages/domain/pulse";
import * as messages from "@/modules/messages/server/messages";
import { requireUserClient } from "@/server/auth/session";

const id = z.guid();

/** Um campo do formulário que não tem o formato esperado é "não encontrada", nunca erro do servidor. */
function expected<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : notFound();
}

async function session() {
  if (!instance.messages.enabled) notFound();
  const { user, client } = await requireUserClient();
  return { userId: user.id, client: client as unknown as messages.MessagesClient };
}

const field = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
};

const conversationPath = (conversation: string) => `/mensagens/${conversation}`;

/** Volta para a tela com o resultado na URL: só códigos conhecidos, nunca texto. */
function back(path: string, outcome: messages.Outcome, done: string): never {
  revalidatePath("/", "layout");
  if (outcome.status === "done") redirect(`${path}?ok=${done}`);
  const minutes = outcome.error === "rate_limited" && outcome.minutes ? `&min=${outcome.minutes}` : "";
  redirect(`${path}?erro=${outcome.error}${minutes}`);
}

export async function sendMessageAction(_state: SendState, form: FormData): Promise<SendState> {
  const { client } = await session();
  const draft = field(form, "texto");
  const parsed = parseMessageText(draft);
  if (!parsed.ok) return { error: parsed.error, draft };
  const result = await messages.sendMessage(client, expected(id, field(form, "para")), parsed.text);
  if (result.status === "error") {
    return { error: result.error, minutes: result.error === "rate_limited" ? result.minutes : undefined, draft };
  }
  revalidatePath("/", "layout");
  // Já na conversa: só esvazia o campo. A tela se atualiza sozinha, então o campo não pode depender do que ela mostra.
  if (field(form, "conversa") === result.conversationId) return { draft: "" };
  redirect(conversationPath(result.conversationId));
}

export async function searchRecipientsAction(_state: SearchState, form: FormData): Promise<SearchState> {
  const { client, userId } = await session();
  const parsed = parseRecipientTerm(field(form, "nome"));
  if (parsed.kind === "none") return { term: "", result: null };
  if (parsed.kind === "short") return { term: parsed.term, result: { ok: false, error: "short" } };
  return { term: parsed.term, result: await messages.findRecipients(client, userId, parsed.term) };
}

/** Chamada pela conversa já aberta, não na renderização: a pré-carga de um link não marca como lida. */
export async function markReadAction(conversation: string, until: string): Promise<void> {
  const { client } = await session();
  await messages.markConversationRead(client, expected(id, conversation), expected(z.iso.datetime({ offset: true }), until));
  revalidatePath("/", "layout");
}

export async function unreadCountAction(): Promise<number> {
  const { client } = await session();
  return messages.countUnreadMessages(client);
}

export async function conversationPulseAction(conversation: string): Promise<Pulse | null> {
  const { client, userId } = await session();
  return messages.readConversationPulse(client, userId, expected(id, conversation));
}

export async function inboxPulseAction(): Promise<Pulse | null> {
  const { client } = await session();
  return messages.readInboxPulse(client);
}

export async function deleteForMeAction(form: FormData): Promise<void> {
  const { client } = await session();
  const path = conversationPath(expected(id, field(form, "conversa")));
  back(path, await messages.deleteMessageForMe(client, expected(id, field(form, "mensagem"))), "deleted");
}

export async function deleteForBothAction(form: FormData): Promise<void> {
  const { client } = await session();
  const path = conversationPath(expected(id, field(form, "conversa")));
  back(path, await messages.deleteMessageForBoth(client, expected(id, field(form, "mensagem"))), "deleted");
}

export async function deleteConversationAction(form: FormData): Promise<void> {
  const { client } = await session();
  const conversation = expected(id, field(form, "conversa"));
  const outcome = await messages.deleteConversationForMe(client, conversation);
  back(outcome.status === "done" ? "/mensagens" : conversationPath(conversation), outcome, "deletedConversation");
}

export async function reportMessageAction(form: FormData): Promise<void> {
  const { client } = await session();
  const path = conversationPath(expected(id, field(form, "conversa")));
  const reason = parseReportReason(field(form, "motivo"));
  back(path, await messages.reportMessage(client, expected(id, field(form, "mensagem")), reason), "reported");
}

const minutesOf = (outcome: messages.Outcome): string =>
  outcome.status === "error" && outcome.error === "rate_limited" && outcome.minutes ? `&min=${outcome.minutes}` : "";

/** O bloqueio vem primeiro e não depende da denúncia (ADR 0023 §9): recusada ela, a pessoa fica bloqueada. */
export async function blockAction(form: FormData): Promise<void> {
  const { client } = await session();
  const conversation = expected(id, field(form, "conversa"));
  const path = conversationPath(conversation);
  const blocked = await messages.blockMember(client, expected(id, field(form, "pessoa")));
  if (blocked.status === "error" || field(form, "denunciar") !== "1") back(path, blocked, "blocked");
  const reported = await messages.reportConversation(client, conversation, parseReportReason(field(form, "motivo")));
  revalidatePath("/", "layout");
  redirect(reported.status === "done" ? `${path}?ok=blockedAndReported` : `${path}?erro=blockedNotReported${minutesOf(reported)}`);
}

/** Para quem já bloqueou e ainda quer denunciar (a denúncia recusada antes, por exemplo). */
export async function reportConversationAction(form: FormData): Promise<void> {
  const { client } = await session();
  const conversation = expected(id, field(form, "conversa"));
  back(conversationPath(conversation), await messages.reportConversation(client, conversation, parseReportReason(field(form, "motivo"))), "reported");
}

export async function unblockAction(form: FormData): Promise<void> {
  const { client } = await session();
  const conversation = field(form, "conversa");
  const path = conversation === "" ? "/conta/bloqueados" : conversationPath(expected(id, conversation));
  back(path, await messages.unblockMember(client, expected(id, field(form, "pessoa"))), "unblocked");
}
