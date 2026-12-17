// Consulta periódica das mensagens (ADR 0023). GET à parte, e não ação do servidor: as ações andam em fila, e uma
// consulta em curso seguraria o Enviar. Só leitura, com o JWT e a RLS; sem texto nem nome na resposta.
import { z } from "zod";
import { instance } from "@config/instance";
import { countPendingApprovals } from "@/modules/activities/server/approvals";
import * as messages from "@/modules/messages/server/messages";
import { countPendingContactRequests } from "@/modules/profiles/server/contact-requests";
import type { ProfileDbClient } from "@/modules/profiles/types";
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
  // O contador do menu pede tudo de uma vez: não lidas, pedidos de contato (#591) e entregas para aprovar (#637).
  if (from === "contador") {
    const [count, contact, deliveries] = await Promise.all([
      messages.countUnreadMessages(db),
      countPendingContactRequests(client as unknown as ProfileDbClient, user.id, new Date()),
      countPendingApprovals(client as unknown as Parameters<typeof countPendingApprovals>[0]),
    ]);
    return Response.json({ count, contact, deliveries }, { headers: NO_STORE });
  }
  const pulse = from === "caixa" ? await messages.readInboxPulse(db) : await messages.readConversationPulse(db, user.id, from);
  return Response.json({ pulse }, { headers: NO_STORE });
}
