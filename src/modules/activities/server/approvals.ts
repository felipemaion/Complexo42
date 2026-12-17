// Quantas entregas esperam a aprovação de quem está logado (#637). Cliente com o JWT da pessoa (R14): o banco decide.
import "server-only";
import { z } from "zod";
import { log } from "@/server/log";

type RpcClient = { rpc(name: "activity_approvals_pending"): PromiseLike<{ data: unknown; error: { code?: string } | null }> };
const total = z.number().int().nonnegative();

/** Falha na leitura: sem contador (a tela de atividades continua mostrando o que há). */
export async function countPendingApprovals(client: RpcClient): Promise<number> {
  const { data, error } = await client.rpc("activity_approvals_pending");
  const parsed = error ? null : total.safeParse(data);
  if (parsed?.success) return parsed.data;
  log.warn("activity_approvals_count_failed", { reason: error?.code?.slice(0, 16) ?? "invalid" });
  return 0;
}
