// Os contadores de pendência (#591, #637), lidos uma vez só por requisição: a moldura (abas) e o Início pedem os mesmos.
import "server-only";
import { cache } from "react";
import { countPendingApprovals } from "@/modules/activities/server/approvals";
import { countPendingContactRequests } from "@/modules/profiles/server/contact-requests";
import type { ProfileDbClient } from "@/modules/profiles/types";
import { requireUserClientBeforeHouse } from "@/server/auth/session";

export const readContactCount = cache(async (): Promise<number> => {
  const { user, client } = await requireUserClientBeforeHouse();
  return countPendingContactRequests(client as unknown as ProfileDbClient, user.id, new Date());
});

export const readApprovalCount = cache(async (): Promise<number> => {
  const { client } = await requireUserClientBeforeHouse();
  return countPendingApprovals(client as unknown as Parameters<typeof countPendingApprovals>[0]);
});
