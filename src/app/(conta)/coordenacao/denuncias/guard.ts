// Quem chega às telas das denúncias (ADR 0023 §9): gestor, com as mensagens ligadas. Só conforto: o banco decide o que
// cada um lista, abre e encerra (R15).
import "server-only";
import { notFound, redirect } from "next/navigation";
import { instance } from "@config/instance";
import { COORDINATION_PATH, readCoordinationMenu } from "@/modules/access";
import type { MessagesClient } from "@/modules/messages/server/messages";
import type { requireUserClient } from "@/server/auth/session";

export async function reportsSession({ user, client }: Awaited<ReturnType<typeof requireUserClient>>): Promise<MessagesClient> {
  if (!instance.messages.enabled) notFound();
  if (!(await readCoordinationMenu(client, user.id)).waitlist) redirect(COORDINATION_PATH);
  return client as unknown as MessagesClient;
}
