import "server-only";
import { z } from "zod";
import type { HouseClient } from "@/modules/houses";
import { mapCovers } from "../domain/coverage";

const row = z.object({ path: z.string() });

/** Os mapas têm o que mostrar para esta unidade? Sem conseguir lê-la, sim: o mapa segue como antes. */
export async function readMapCoverage(client: HouseClient, unitId: string): Promise<boolean> {
  const { data, error } = await client.from("units").select("path").eq("id", unitId).maybeSingle();
  const parsed = error ? null : row.safeParse(data);
  return parsed?.success ? mapCovers(parsed.data.path) : true;
}
