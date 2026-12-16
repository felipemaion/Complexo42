// O recorte de uma tela de comando (#661), no servidor: o escopo pedido, se for da pessoa, e as unidades dele.
import "server-only";
import { z } from "zod";
import type { HouseClient } from "@/modules/houses";

const rows = z.array(z.object({ id: z.string(), path: z.string() }));

/** A unidade e todas as de baixo. Falha na leitura: vazio, para não mostrar como do escopo o que é de fora. */
export async function readSubtreeUnitIds(client: HouseClient, unitId: string): Promise<Set<string>> {
  const { data, error } = await client.from("units").select("id,path");
  const parsed = error ? null : rows.safeParse(data);
  const root = parsed?.success ? parsed.data.find((unit) => unit.id === unitId)?.path : undefined;
  if (!parsed?.success || root === undefined) return new Set();
  return new Set(parsed.data.filter((unit) => unit.path === root || unit.path.startsWith(`${root}.`)).map((unit) => unit.id));
}
