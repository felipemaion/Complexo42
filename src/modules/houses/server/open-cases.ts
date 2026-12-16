import "server-only";
import type { HouseClient } from "../types";

/** Há caso aberto que quem chama pode ver (a RLS decide)? Se a leitura falhar, responde sim: a fila não some por erro. */
export async function hasOpenCases(client: HouseClient): Promise<boolean> {
  const { data, error } = await client.from("house_analysis_requests").select("id").eq("status", "open").limit(1);
  return Boolean(error) || (Array.isArray(data) && data.length > 0);
}
