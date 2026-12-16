// Consulta periódica das mensagens (ADR 0023). GET à parte, e não ação do servidor: as ações andam em fila, e uma
// consulta em curso seguraria o Enviar. Só leitura, com o JWT e a RLS; sem texto nem nome na resposta.
import { z } from "zod";
import { instance } from "@config/instance";
import * as messages from "@/modules/messages/server/messages";
import { requireUserClient } from "@/server/auth/session";

const NO_STORE = { "Cache-Control": "private, no-store" };
const conversationId = z.guid();

/** `de`: "contador", "caixa" ou o id de uma conversa. */
export async function GET(request: Request): Promise<Response> {
  const from = new URL(request.url).searchParams.get("de") ?? "";
  const isKnown = from === "contador" || from === "caixa" || conversationId.safeParse(from).success;
  if (!instance.messages.enabled || !isKnown) return new Response(null, { status: 404, headers: NO_STORE });
  const { user, client } = await requireUserClient();
  const db = client as unknown as messages.MessagesClient;
  if (from === "contador") return Response.json({ count: await messages.countUnreadMessages(db) }, { headers: NO_STORE });
  const pulse = from === "caixa" ? await messages.readInboxPulse(db) : await messages.readConversationPulse(db, user.id, from);
  return Response.json({ pulse }, { headers: NO_STORE });
}
