// As não lidas de quem está na sessão, lidas uma vez só por requisição: a moldura (número na aba) e o Início (aviso)
// pedem o mesmo.
import "server-only";
import { cache } from "react";
import { countUnreadMessages, type MessagesClient } from "@/modules/messages/server/messages";
import { requireUserClient } from "@/server/auth/session";

export const readUnreadCount = cache(async (): Promise<number> => {
  const { client } = await requireUserClient();
  return countUnreadMessages(client as unknown as MessagesClient);
});
