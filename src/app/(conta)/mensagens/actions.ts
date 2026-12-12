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
import * as messages from "@/modules/messages/server/messages";
import { requireUserClient } from "@/server/auth/session";

const id = z.guid();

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
  const result = await messages.sendMessage(client, id.parse(field(form, "para")), parsed.text);
  if (result.status === "error") {
    return { error: result.error, minutes: result.error === "rate_limited" ? result.minutes : undefined, draft };
  }
  revalidatePath("/", "layout");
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
  await messages.markConversationRead(client, id.parse(conversation), z.iso.datetime({ offset: true }).parse(until));
  revalidatePath("/", "layout");
}

export async function unreadCountAction(): Promise<number> {
  const { client } = await session();
  return messages.countUnreadMessages(client);
}

export async function deleteForMeAction(form: FormData): Promise<void> {
  const { client } = await session();
  const path = conversationPath(id.parse(field(form, "conversa")));
  back(path, await messages.deleteMessageForMe(client, id.parse(field(form, "mensagem"))), "deleted");
}

export async function deleteForBothAction(form: FormData): Promise<void> {
  const { client } = await session();
  const path = conversationPath(id.parse(field(form, "conversa")));
  back(path, await messages.deleteMessageForBoth(client, id.parse(field(form, "mensagem"))), "deleted");
}

export async function deleteConversationAction(form: FormData): Promise<void> {
  const { client } = await session();
  const conversation = id.parse(field(form, "conversa"));
  const outcome = await messages.deleteConversationForMe(client, conversation);
  back(outcome.status === "done" ? "/mensagens" : conversationPath(conversation), outcome, "deletedConversation");
}

export async function reportMessageAction(form: FormData): Promise<void> {
  const { client } = await session();
  const path = conversationPath(id.parse(field(form, "conversa")));
  const reason = parseReportReason(field(form, "motivo"));
  back(path, await messages.reportMessage(client, id.parse(field(form, "mensagem")), reason), "reported");
}

/** O bloqueio vem primeiro e não depende da denúncia (ADR 0023 §9): recusada ela, a pessoa fica bloqueada. */
export async function blockAction(form: FormData): Promise<void> {
  const { client } = await session();
  const conversation = id.parse(field(form, "conversa"));
  const path = conversationPath(conversation);
  const blocked = await messages.blockMember(client, id.parse(field(form, "pessoa")));
  if (blocked.status === "error" || field(form, "denunciar") !== "1") back(path, blocked, "blocked");
  const reported = await messages.reportConversation(client, conversation, parseReportReason(field(form, "motivo")));
  revalidatePath("/", "layout");
  redirect(reported.status === "done" ? `${path}?ok=blockedAndReported` : `${path}?erro=blockedNotReported`);
}

export async function unblockAction(form: FormData): Promise<void> {
  const { client } = await session();
  back("/conta/bloqueados", await messages.unblockMember(client, id.parse(field(form, "pessoa"))), "unblocked");
}
