// Contagem do que espera por quem está logado (#678). Cliente com o JWT da pessoa (R14): o banco decide o que conta.
import "server-only";
import { z } from "zod";
import type { HouseClient } from "@/modules/houses";
import { pendingQueueKeys, type PendingQueue } from "../domain/pending-queues";

const rows = z.array(z.object({ queue: z.enum(pendingQueueKeys), total: z.number().int().nonnegative() }));

export async function readPending(client: HouseClient): Promise<Map<PendingQueue, number> | null> {
  const { data, error } = await client.rpc("coordination_pending", {});
  const parsed = error ? null : rows.safeParse(data);
  return parsed?.success ? new Map(parsed.data.map((row) => [row.queue, row.total])) : null;
}
